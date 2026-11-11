#!/usr/bin/env node
/**
 * Show or change one company's module entitlements and edition defaults. Entitlement writes use the
 * service-role-only app_private.entitlement_set function; set and apply-edition require a reason.
 *
 *   node scripts/fleet/entitlements.mjs show --slug test
 *   node scripts/fleet/entitlements.mjs set --slug test --module hr --off --reason "Pilot ended"
 *   node scripts/fleet/entitlements.mjs diff --slug test --edition developers
 *   node scripts/fleet/entitlements.mjs apply-edition --slug test --edition developers --reason "Edition review"
 *   node scripts/fleet/entitlements.mjs apply-defaults --slug test --edition developers [--dry-run]
 *
 * Every non-test slug also needs --allow-company <same-slug>, including --new-company.
 * New-company mode verifies the untouched seed and applies entitlements, defaults and edition metadata.
 */
import { pathToFileURL } from 'node:url';
import { companiesFrom, REGISTRY } from './lib/aiBilling.mjs';
import { readOnly } from './lib/apply.mjs';
import { printHelpIf } from './lib/billing.mjs';
import { runSql as managementRunSql } from './lib/supabase.mjs';
import {
  applyEditionDefaults,
  applyEditionToNewCompany,
  assertEditionChangeAllowed,
  companyEditionSetSql,
  companyEditionSetterPresent,
  computeEditionPlan,
  editionDetail,
  entitlementSetSql,
  formatEditionDiff,
  formatEntitlementTable,
  formatEntitlementValue,
  parseEntitlementArgs,
  planEditionApply,
  readCompanyEdition,
  readEntitlementRows,
} from './lib/entitlements.mjs';

export async function main(args, {
  runForCompany = (company) => (sql) => managementRunSql(company.ref, sql),
  companies = companiesFrom,
  log = console.log,
} = {}) {
  if (printHelpIf(args, import.meta.url, log)) return;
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
    const plan = computeEditionPlan({
      rows,
      edition: options.edition,
      replaceGrandfathered: true,
      dropAddons: options.dropAddons,
    });
    if (plan.changes.length || plan.kept.length) log(formatEditionDiff(plan));
    log(editionDetail({ ...plan, edition: options.edition, dryRun: true }));
    return;
  }

  if (options.command === 'set') {
    const sql = entitlementSetSql(options, options.reason);
    if (options.dryRun) {
      const rows = await readEntitlementRows(readOnly(runSql));
      const current = rows.find((row) => row.key === options.module);
      if (!current) throw new Error(`The company has no ${options.module} module row.`);
      log(`DRY RUN ${company.slug}: ${options.module} ${formatEntitlementValue({
        entitled: current.entitled,
        source: current.source,
        paidUntil: current.paid_until,
      })} → ${formatEntitlementValue(options)}`);
      log(sql);
      return;
    }
    await runSql(sql);
    log(`${company.slug}: ${options.module} ${options.entitled ? 'entitled' : 'not entitled'} (source ${options.source}).`);
    return;
  }

  if (options.command === 'apply-defaults') {
    const currentEdition = await readCompanyEdition(readOnly(runSql));
    assertEditionChangeAllowed({
      edition: options.edition,
      registryEdition: company.edition,
      databaseEdition: currentEdition.edition,
      changeEdition: options.changeEdition,
    });
    const result = await applyEditionDefaults({
      runSql: options.dryRun ? readOnly(runSql) : runSql,
      edition: options.edition,
      dryRun: options.dryRun,
    });
    if (options.dryRun) log(`DRY RUN ${company.slug}`);
    log(`${company.slug}: ${result.detail}`);
    for (const key of result.unchanged) log(`${key}: already set; left unchanged.`);
    for (const key of result.skipped) log(`${key}: skipped (${result.skippedReasons[key] ?? 'no settings home'}).`);
    return;
  }

  if (options.newCompany) {
    let planned;
    const detail = await applyEditionToNewCompany({
      runSql,
      edition: options.edition,
      reason: options.reason,
      dryRun: options.dryRun,
      registryEntry: company,
      dropAddons: options.dropAddons,
      onPlan: (plan) => { planned = plan; },
    });
    if (options.dryRun) {
      log(`DRY RUN ${company.slug}: ${planned.changes.length} entitlement calls; ${planned.kept.length} kept`);
      if (planned.changes.length || planned.kept.length) log(formatEditionDiff(planned));
      if (planned.statements.length) log(planned.statements.join('\n'));
    }
    log(detail);
    return;
  }

  const currentEdition = await readCompanyEdition(readOnly(runSql));
  assertEditionChangeAllowed({
    edition: options.edition,
    registryEdition: company.edition,
    databaseEdition: currentEdition.edition,
    changeEdition: options.changeEdition,
  });
  const plan = await planEditionApply({
    runSql: options.dryRun ? readOnly(runSql) : runSql,
    edition: options.edition,
    reason: options.reason,
    dryRun: options.dryRun,
    replaceGrandfathered: options.replaceGrandfathered,
    dropAddons: options.dropAddons,
    keepCurrentAs: options.keepCurrentAs,
  });
  const recordEdition = options.changeEdition
    || (!currentEdition.rowPresent && (!company.edition || company.edition === options.edition));
  const editionSql = recordEdition ? companyEditionSetSql(options.edition, options.reason) : '';
  if (editionSql && !await companyEditionSetterPresent(options.dryRun ? readOnly(runSql) : runSql)) {
    throw new Error('Recording the company edition requires app_private.edition_set(text,text).');
  }
  if (options.dryRun) {
    log(`DRY RUN ${company.slug}: ${plan.changes.length} entitlement calls; ${plan.kept.length} kept`);
    if (plan.changes.length || plan.kept.length) log(formatEditionDiff(plan));
    if (plan.sql) log(plan.sql);
    if (editionSql) log(editionSql);
  } else {
    if (plan.sql) await runSql(plan.sql);
    if (editionSql) await runSql(editionSql);
  }
  log(editionDetail(plan));
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}

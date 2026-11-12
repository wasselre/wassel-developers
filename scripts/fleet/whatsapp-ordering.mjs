#!/usr/bin/env node
import { pathToFileURL } from 'node:url';
import { companiesFrom, REGISTRY } from './lib/aiBilling.mjs';
import { runSql as managementRunSql } from './lib/supabase.mjs';

export function whatsappOrderingSql(enabled) {
  return `UPDATE public.app_whatsapp_line_service_settings SET ordering_enabled=${enabled ? 'true' : 'false'}, updated_at=now() WHERE id RETURNING ordering_enabled`;
}

export async function main(args, {
  runForCompany = company => sql => managementRunSql(company.ref, sql),
  companies = companiesFrom,
  log = console.log,
} = {}) {
  const on = args.includes('--on');
  const off = args.includes('--off');
  if (on === off) throw new Error('Pass exactly one of --on or --off.');
  if (!args.includes('--slug')) throw new Error('Pass --slug <company>.');
  const allowed = new Set(['--slug', '--on', '--off', '--apply']);
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (!allowed.has(arg)) throw new Error(`Unknown option: ${arg}`);
    if (arg === '--slug') {
      if (!args[index + 1] || args[index + 1].startsWith('--')) throw new Error('Pass --slug <company>.');
      index += 1;
    }
  }
  const apply = args.includes('--apply');
  const [company] = companies(args, REGISTRY, { projectRef: false });
  const sql = whatsappOrderingSql(on);
  if (!apply) {
    log(`DRY RUN ${company.slug}: WhatsApp line ordering ${on ? 'on' : 'off'}\n${sql}`);
    return { applied: false, slug: company.slug, enabled: on, sql };
  }
  await runForCompany(company)(sql);
  log(`${company.slug}: WhatsApp line ordering ${on ? 'on' : 'off'}`);
  return { applied: true, slug: company.slug, enabled: on, sql };
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main(process.argv.slice(2)).catch(error => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}

#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { api } from './lib/supabase.mjs';
import { activeRegistryCompanies, readFleetRegistry } from './lib/onboardingSteps.mjs';
import { buildAuthTemplatePatch } from './lib/email.mjs';

export const AUTH_SETTINGS = JSON.parse(readFileSync(new URL('../../config/auth-settings.json', import.meta.url), 'utf8'));

export function buildAuthPatch(config, { origin, reachableOrigin }, { redirects = false } = {}) {
  if (!redirects) return { ...config.settings };
  const redirectPath = config.redirectPath ?? '/auth/reset-password';
  return {
    ...config.settings,
    site_url: origin,
    uri_allow_list: `${origin}${redirectPath},${reachableOrigin}${redirectPath},${reachableOrigin}/**`,
  };
}

export function changedAuthFields(current, patch) {
  return Object.fromEntries(Object.entries(patch)
    .filter(([key, value]) => JSON.stringify(current?.[key]) !== JSON.stringify(value))
    .map(([key, after]) => [key, { before: current?.[key] ?? null, after }]));
}

export async function main(argv = process.argv.slice(2), {
  call = api,
  readRegistry = readFleetRegistry,
  log = console.log,
  warn = console.warn,
} = {}) {
  const slugIndex = argv.indexOf('--slug');
  const slug = slugIndex === -1 ? undefined : argv[slugIndex + 1];
  if (slug?.startsWith('--')) throw new Error('--slug needs a value.');
  const apply = argv.includes('--apply');
  const redirects = argv.includes('--redirects');
  const templates = argv.includes('--templates');
  const { companies } = await readRegistry({ allowFileFallback: !apply });
  const matching = Object.entries(companies ?? {}).filter(([key]) => !slug || key === slug);
  if (slug && !matching.length) throw new Error(`Company not found in the registry: ${slug}`);
  const selected = activeRegistryCompanies(Object.fromEntries(matching), warn);
  const results = [];

  for (const [companySlug, company] of selected) {
    const origin = company.origin ?? `https://${companySlug}.app.wassel.re`;
    const reachableOrigin = company.versionOrigin ?? company.origin ?? origin;
    const patch = buildAuthPatch(AUTH_SETTINGS, { origin, reachableOrigin }, { redirects });
    if (templates) {
      if (!company.nameEn || !company.nameAr) {
        warn(`Skipping ${companySlug}: templates need nameEn and nameAr.`);
        continue;
      }
      Object.assign(patch, buildAuthTemplatePatch(company));
    }
    const current = await call(`/projects/${company.ref}/config/auth`);
    const changes = changedAuthFields(current, patch);
    log(`\n== ${companySlug}${apply ? '' : ' (dry run; pass --apply to change Auth settings)'}`);
    if (!Object.keys(changes).length) {
      log('No Auth settings changed.');
      results.push({ slug: companySlug, changes: {} });
      continue;
    }
    log(JSON.stringify(changes, null, 2));
    if (apply) await call(`/projects/${company.ref}/config/auth`, {
      method: 'PATCH',
      body: Object.fromEntries(Object.entries(changes).map(([key, value]) => [key, value.after])),
    });
    results.push({ slug: companySlug, changes });
  }
  if (!apply) log('\nDry run only; no Auth settings were changed.');
  return results;
}

if (fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}

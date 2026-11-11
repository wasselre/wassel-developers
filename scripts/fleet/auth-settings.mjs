#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { api } from './lib/supabase.mjs';
import { readFleetRegistry } from './lib/onboardingSteps.mjs';

export const AUTH_SETTINGS = JSON.parse(readFileSync(new URL('../../config/auth-settings.json', import.meta.url), 'utf8'));

export function buildAuthPatch(config, { origin, reachableOrigin }) {
  const redirectPath = config.redirectPath ?? '/auth/reset-password';
  return {
    ...config.settings,
    site_url: origin,
    uri_allow_list: `${origin}${redirectPath},${reachableOrigin}${redirectPath},${reachableOrigin}/**`,
  };
}

export async function main(argv = process.argv.slice(2)) {
  const slugIndex = argv.indexOf('--slug');
  const slug = slugIndex === -1 ? undefined : argv[slugIndex + 1];
  const apply = argv.includes('--apply');
  const { companies } = await readFleetRegistry();
  const selected = slug ? Object.entries(companies).filter(([key]) => key === slug) : Object.entries(companies);
  if (slug && !selected.length) throw new Error(`Company not found in the registry: ${slug}`);

  for (const [companySlug, company] of selected) {
    const origin = company.origin;
    const reachableOrigin = company.versionOrigin ?? company.origin;
    if (!origin || !reachableOrigin || !company.ref) throw new Error(`Company ${companySlug} needs ref, origin and versionOrigin.`);
    const patch = buildAuthPatch(AUTH_SETTINGS, { origin, reachableOrigin });
    if (!apply) {
      console.log(`\n== ${companySlug} (dry run; pass --apply to change Auth settings)`);
      console.log(JSON.stringify(patch, null, 2));
      continue;
    }
    await api(`/projects/${company.ref}/config/auth`, { method: 'PATCH', body: patch });
    console.log(`${companySlug}: Auth settings applied.`);
  }
  if (!apply) console.log('\nDry run only; no Auth settings were changed.');
}

if (fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}

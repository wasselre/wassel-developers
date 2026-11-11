// Owner-authorized provider reuse. Reads only selected provider secret values
// from the named source Vercel project, and data-resource keys from the bound project.
// Never pulls a source .env file or changes either project's deployment settings.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deploymentBinding } from '../validate-project-env.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const options = process.argv.slice(2);
assert.equal(options.length, 6, 'Supply --source-project, --team and --vercel-cli');
const args = Object.fromEntries(Array.from({ length: 3 }, (_, i) => [options[i * 2], options[i * 2 + 1]]));
assert.match(args['--source-project'] ?? '', /^prj_[A-Za-z0-9]+$/);
assert.match(args['--team'] ?? '', /^team_[A-Za-z0-9]+$/);
assert.ok(existsSync(args['--vercel-cli'] ?? ''), 'Vercel CLI entrypoint missing');
const profile = JSON.parse(readFileSync(resolve(root, 'config/file-ai.json'), 'utf8'));
const isolation = deploymentBinding();
assert.equal(isolation.application, 'wassel-developers');
assert.equal(profile.credentials.policy, 'owner-authorized-provider-reuse');
assert.deepEqual(profile.credentials.sharedProviderKeys, ['ANTHROPIC_API_KEY', 'FAL_KEY']);
assert.notEqual(args['--source-project'], isolation.vercelProjectId);

const captureJson = (entrypoint, parameters) => {
  try {
    return JSON.parse(execFileSync(process.execPath, [entrypoint, ...parameters], {
      cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 60_000,
    }));
  } catch {
    // A process error may contain captured secret output. Never echo the error.
    throw new Error('Authenticated CLI read failed; captured output withheld');
  }
};
const api = (path) => captureJson(args['--vercel-cli'], ['api', path, '--raw', '--non-interactive']);
const metadata = api(`/v10/projects/${args['--source-project']}/env?teamId=${args['--team']}`);
const selected = profile.credentials.sharedProviderKeys.map((name) => {
  const candidates = name === 'ANTHROPIC_API_KEY' ? ['APP_ANTHROPIC_API_KEY', name] : [name];
  for (const candidate of candidates) {
    const matches = metadata.envs.filter((entry) => entry.key === candidate
      && entry.target?.includes('production') && !entry.gitBranch && !entry.customEnvironmentIds?.length);
    if (matches.length) {
      assert.equal(matches.length, 1, `Expected one default production ${candidate}`);
      return { name, entry: matches[0] };
    }
  }
  assert.fail(`Expected one default production ${candidates.join(' or legacy ')}`);
});
const providers = {};
for (const { name, entry } of selected) {
  assert.match(entry.id, /^[A-Za-z0-9_-]+$/);
  const secret = api(`/v1/projects/${args['--source-project']}/env/${entry.id}?teamId=${args['--team']}`);
  assert.equal(secret.key, entry.key);
  assert.equal(typeof secret.value, 'string');
  assert.ok(secret.value.length > 20 && !/[\r\n]/.test(secret.value), 'Provider value invalid or unavailable');
  providers[name] = secret.value;
}

const keys = captureJson(resolve(root, 'node_modules/supabase/dist/supabase.js'), [
  'projects', 'api-keys', '--project-ref', isolation.supabaseProjectRef, '--reveal', '--output', 'json',
]);
const keyOf = (name) => {
  const row = keys.find((item) => item.name === name && item.type === 'legacy');
  const value = row?.api_key ?? row?.key;
  assert.equal(typeof value, 'string', `Project ${name} key unavailable`);
  // Validate the legacy token's project claim before any local persistence.
  const claims = JSON.parse(Buffer.from(value.split('.')[1], 'base64url').toString());
  assert.equal(claims.ref, isolation.supabaseProjectRef);
  assert.equal(claims.role, name);
  return value;
};
const anonKey = keyOf('anon');
const local = {
  APP_PROJECT_REF: isolation.supabaseProjectRef,
  SUPABASE_URL: `https://${isolation.supabaseProjectRef}.supabase.co`,
  SUPABASE_SERVICE_ROLE_KEY: keyOf('service_role'),
  ...providers,
  FAL_BASE_URL: 'https://queue.fal.run',
  FAL_TRANSCRIBE_MODEL_ID: profile.transcription.model,
  POLL_INTERVAL_MS: String(profile.queue.pollIntervalMs),
  WATCHDOG_INTERVAL_MS: String(profile.queue.watchdogIntervalMs),
};
const privatePath = resolve(root, profile.credentials.localEnvironmentFile);
assert.equal(privatePath, resolve(root, '.env.file-ai.local'));
execFileSync('git', ['check-ignore', '--quiet', privatePath], { cwd: root });
writeFileSync(privatePath, Object.entries(local).map(([name, value]) => `${name}=${JSON.stringify(value)}`).join('\n') + '\n', { mode: 0o600 });
// Browser configuration contains only this project's public settings.
const browserPath = resolve(root, '.env.local');
if (!existsSync(browserPath)) {
  execFileSync('git', ['check-ignore', '--quiet', browserPath], { cwd: root });
  writeFileSync(browserPath, `VITE_SUPABASE_URL=${local.SUPABASE_URL}\nVITE_SUPABASE_ANON_KEY=${anonKey}\n`, { mode: 0o600 });
}
console.log('Configured only the authorized Anthropic/fal production keys and independent project database keys.');
console.log('Secrets saved to ignored .env.file-ai.local; no remote settings, migrations, deployment or worker activation changed.');

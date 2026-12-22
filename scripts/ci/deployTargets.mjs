// Which deployments a push to main rebuilds, so ship.mjs waits for those and only those.
//
// The file lists copy the Cloud Build triggers in wassel-ksa-shared (docs/deployment.md, "Code: a push to main deploys
// by itself"). Change them together: a list here that misses a trigger's file makes ship skip a deployment that does
// rebuild, and one that adds a file makes ship wait for a build that never starts (HQ-only ship, 22 Dec 2026: it waited
// for test.app, which `test-app-main` does not rebuild for control/**). Check them with:
//   gcloud builds triggers list --region=me-central2 --project=wassel-ksa-shared
//     --format="table(name,includedFiles.list(),ignoredFiles.list())"

/** `test-app-main`'s ignoredFiles: every other changed file rebuilds the test company's app. */
export const APP_IGNORED = [
  'docs/**', '*.md', '**/*.md', 'control/**', '*-preview.html', 'infra/connect-relay/**', 'cloudbuild/hq.yaml',
  'cloudbuild/hq.Dockerfile', 'cloudbuild/relay.yaml', 'cloudbuild/relay.Dockerfile', 'scripts/product/**',
  'scripts/jobs/**', 'scripts/hq-dev/**', '**/*.test.ts', '**/*.test.tsx', '**/*.test.mjs', '.github/**', '.claude/**',
  '.codex/**',
];

/** `hq-main`'s includedFiles: only these rebuild HQ. */
export const HQ_INCLUDED = [
  'control/app/**', 'cloudbuild/hq.yaml', 'cloudbuild/hq.Dockerfile', 'scripts/jobs/build-hq.mjs',
  'scripts/jobs/hqMapKeys.mjs', 'scripts/jobs/control-binding.json', 'scripts/jobs/review-binding.json',
  'scripts/fleet/lib/controlBinding.mjs', 'server/hq.ts', 'server/app.ts', 'server/build.mjs', 'server/precompress.mjs',
  'server/health.mjs', 'package.json', 'package-lock.json',
];

/** The test company's address: main deploys only there (customers follow `release`, AGENTS.md product rule 8). */
export const TEST_ORIGIN = 'https://test.app.wassel.re';
export const HQ_ORIGIN = 'https://hq.wassel.re';

const trim = (origin) => origin.replace(/\/+$/, '');

/** Cloud Build's glob (doublestar): `**` spans folders, `*` and `?` stay inside one. */
export function globToRegExp(glob) {
  let out = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === '*' && glob[i + 1] === '*') {
      const slashAfter = glob[i + 2] === '/';
      out += slashAfter ? '(?:.*/)?' : '.*';
      i += slashAfter ? 2 : 1;
    } else if (c === '*') out += '[^/]*';
    else if (c === '?') out += '[^/]';
    else out += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${out}$`);
}

const matcher = (globs) => {
  const patterns = globs.map(globToRegExp);
  return (path) => patterns.some((pattern) => pattern.test(path));
};
const appIgnored = matcher(APP_IGNORED);
const hqIncluded = matcher(HQ_INCLUDED);

/**
 * The deployments these changed files rebuild, each with the address that tells its live commit. APP_ORIGIN, when this
 * shell names one, replaces the test company's address (since 14 Dec 2026); HQ_ORIGIN does the same for HQ.
 */
export function deployTargets(files, env = process.env) {
  const targets = [];
  if (files.some((file) => !appIgnored(file))) {
    const origin = trim((env.APP_ORIGIN ?? '').trim() || TEST_ORIGIN);
    targets.push({ name: 'the test company app', trigger: 'test-app-main', origin, url: `${origin}/api/version`, read: (body) => body?.sha });
  }
  if (files.some(hqIncluded)) {
    const origin = trim((env.HQ_ORIGIN ?? '').trim() || HQ_ORIGIN);
    targets.push({ name: 'HQ', trigger: 'hq-main', origin, url: `${origin}/version.json`, read: (body) => body?.commit });
  }
  return targets;
}

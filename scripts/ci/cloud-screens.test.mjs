// Which screen checks the cloud builds run (cloudbuild/checks.yaml, cloudbuild/screens.yaml; owner decision, 7 Dec
// 2026): a ship's diff and a locked release's fullcheck/ branch run only the ones their diff edits (verify.mjs
// --screens), main and a hand run every one. The build files' own choice line runs here in bash, as Cloud Build runs it
// after putting in its values; nothing reaches Google Cloud.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '../..');
const BUILDS = ['cloudbuild/checks.yaml', 'cloudbuild/screens.yaml'];

/** The build file's choice line, with Cloud Build's values put in as it does ($$ is a plain $). */
function chooses(file, scope, branch) {
  const line = readFileSync(join(REPO, file), 'utf8').split('\n').find((text) => text.includes('case "$_SCOPE:$BRANCH_NAME" in'));
  expect(line, `${file} has the choice line`).toBeTruthy();
  const script = `choose=no\n${line.trim().replaceAll('$_SCOPE', scope).replaceAll('$BRANCH_NAME', branch).replaceAll('$$', '$')}\necho "$choose"`;
  return execFileSync('bash', ['-c', script], { encoding: 'utf8' }).trim();
}

describe('the cloud builds choose their screen checks', () => {
  for (const file of BUILDS) {
    it(`${file}: from the diff on ship/ and fullcheck/ branches, every one on main and in a hand run`, () => {
      expect(chooses(file, 'diff', 'ship/claude-0123456789ab-x1')).toBe('yes');
      expect(chooses(file, 'full', 'fullcheck/claude-0123456789ab-x1')).toBe('yes');
      expect(chooses(file, 'full', 'main')).toBe('no');
      expect(chooses(file, 'full', '')).toBe('no');
      expect(chooses(file, 'full', 'claude/fullcheck/x')).toBe('no');
    });

    it(`${file}: the chosen ones come from verify.mjs --screens, and none chosen runs none`, () => {
      const text = readFileSync(join(REPO, file), 'utf8');
      expect(text).toMatch(/if \[ "\$\$choose" = yes \]; then[\s\S]*?node scripts\/verify\.mjs --screens/);
      expect(text).not.toMatch(/if \[ "\$_SCOPE" = diff \]; then[\s\S]*?--screens/);
    });
  }
});

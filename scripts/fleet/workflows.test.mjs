/** Text checks for manual-only release workflows; no YAML dependency or GitHub call is needed. */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const files = ['release-start.yml', 'release-continue.yml', 'release-decide.yml', 'release-rollback.yml'];
const workflows = Object.fromEntries(files.map((file) => [file, readFileSync(`.github/workflows/${file}`, 'utf8')]));

describe('release workflows', () => {
  it.each(files)('%s is manual only and serializes the fleet release without cancellation', (file) => {
    const text = workflows[file];
    expect(text).toMatch(/^on:\n  workflow_dispatch:/m);
    expect(text).not.toMatch(/^  (push|pull_request|schedule):/m);
    expect(text).toContain('concurrency:\n  group: fleet-release\n  cancel-in-progress: false');
  });

  it.each(files)('%s checks the allowed actor in the first step of every job', (file) => {
    const text = workflows[file];
    const jobs = text.split(/^  [a-z][a-z0-9-]*:\n/m).slice(1);
    expect(jobs.length).toBeGreaterThan(0);
    for (const job of jobs) {
      const first = job.split('steps:')[1]?.trimStart();
      expect(first).toMatch(/^- name: Check release operator/);
    }
    expect(text).toContain('EXPECTED_ACTOR: ${{ vars.FLEET_ALLOWED_ACTOR }}');
    expect(text).toContain('only the allowed person may run releases');
    expect(text).toContain('[ "$GITHUB_ACTOR" != "$EXPECTED_ACTOR" ]');
  });

  it('gives only continue permission to push the release branch', () => {
    expect(workflows['release-continue.yml']).toContain('permissions:\n  contents: write');
    for (const file of files.filter((name) => name !== 'release-continue.yml')) {
      expect(workflows[file]).toContain('permissions:\n  contents: read');
    }
  });

  it('passes decide text through an environment variable, never shell interpolation', () => {
    const text = workflows['release-decide.yml'];
    expect(text).toContain('TEXT: ${{ inputs.text }}');
    expect(text).toContain('node scripts/fleet/rollout.mjs --decide "$TEXT"');
    expect(text).not.toContain('--decide "${{');
  });

  it('requires durable control records for real start and continue releases', () => {
    for (const file of ['release-start.yml', 'release-continue.yml']) {
      expect(workflows[file]).toContain("vars.FLEET_CONTROL_ENABLED != 'true'");
      expect(workflows[file]).toContain('release records would vanish with the runner');
    }
    expect(workflows['release-continue.yml']).toContain("FLEET_CODE_DEPLOY: ${{ vars.FLEET_CODE_DEPLOY || 'branch' }}");
  });
});

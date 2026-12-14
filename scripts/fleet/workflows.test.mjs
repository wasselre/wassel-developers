/** Text checks for CI and manual-only release workflows; no YAML dependency or GitHub call is needed. */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const files = ['release-start.yml', 'release-continue.yml', 'release-decide.yml', 'release-rollback.yml'];
const workflows = Object.fromEntries(files.map((file) => [file, readFileSync(`.github/workflows/${file}`, 'utf8')]));
const ci = readFileSync('.github/workflows/ci.yml', 'utf8');

describe('CI workflow', () => {
  it('never cancels in-progress runs unconditionally', () => {
    expect(ci).not.toMatch(/^\s*cancel-in-progress:\s*true\s*$/m);
    // Only a pull request or a branch push gives way to a newer run of the same branch; main and the nightly run never.
    expect(ci).toContain("cancel-in-progress: ${{ github.event_name == 'pull_request' || (github.event_name == 'push' && github.ref != 'refs/heads/main') }}");
  });
});

describe('release workflows', () => {
  it.each(files)('%s is manual only, main-only and serializes without cancellation', (file) => {
    const text = workflows[file];
    expect(text).toMatch(/^on:\n  workflow_dispatch:/m);
    expect(text).not.toMatch(/^  (push|pull_request|schedule):/m);
    expect(text).toContain('concurrency:\n  group: fleet-release\n  cancel-in-progress: false');
    expect(text).toContain("if: github.ref == 'refs/heads/main'");
  });

  it.each(files)('%s checks both actors first, including the original actor on a re-run', (file) => {
    const text = workflows[file];
    const jobs = text.split(/^  [a-z][a-z0-9-]*:\n/m).slice(1);
    expect(jobs.length).toBeGreaterThan(0);
    for (const job of jobs) {
      const first = job.split('steps:')[1]?.trimStart();
      expect(first).toMatch(/^- name: Check release operator/);
    }
    expect(text).toContain('EXPECTED_ACTOR: ${{ vars.FLEET_ALLOWED_ACTOR }}');
    expect(text).toContain('TRIGGERING_ACTOR: ${{ github.triggering_actor }}');
    expect(text).toContain('[ "$GITHUB_ACTOR" != "$EXPECTED_ACTOR" ]');
    expect(text).toContain('[ "$TRIGGERING_ACTOR" != "$EXPECTED_ACTOR" ]');
    expect(text).toContain('only the allowed person may run releases');
  });

  it.each(files)('%s keeps provider tokens out of workflow env and installs without scripts', (file) => {
    const text = workflows[file];
    const topLevel = text.split(/^jobs:/m)[0];
    for (const token of ['SUPABASE_ACCESS_TOKEN', 'VERCEL_TOKEN', 'FLY_API_TOKEN']) {
      expect(topLevel).not.toContain(token);
    }
    expect(text).not.toContain('run: npm ci\n');
    expect(text).toContain('npm ci --ignore-scripts');
    expect(text).toContain("FLEET_SECRETS: ${{ vars.FLEET_CONTROL_ENABLED == 'true' && 'control' || 'file' }}");
  });

  it('gives only continue permission to push the release branch', () => {
    expect(workflows['release-continue.yml']).toContain('permissions:\n  contents: write');
    for (const file of files.filter((name) => name !== 'release-continue.yml')) {
      expect(workflows[file]).toContain('permissions:\n  contents: read');
    }
  });

  it('passes a required decision kind and text through environment variables', () => {
    const text = workflows['release-decide.yml'];
    expect(text).toMatch(/kind:\n\s+description:.*\n\s+required: true\n\s+type: choice/);
    for (const kind of ['retry', 'forward-fix', 'rollback', 'abandon']) expect(text).toContain(`- ${kind}`);
    expect(text).toContain('KIND: ${{ inputs.kind }}');
    expect(text).toContain('TEXT: ${{ inputs.text }}');
    expect(text).toContain('node scripts/fleet/rollout.mjs --decide "$TEXT" --decide-kind "$KIND"');
    expect(text).not.toContain('--decide "${{');
  });

  it('checks out main for decisions and rollbacks', () => {
    for (const file of ['release-decide.yml', 'release-rollback.yml']) {
      expect(workflows[file]).toMatch(/uses: actions\/checkout@v4\n\s+with:\n\s+ref: main/);
    }
  });

  it('requires durable control records for real operations and offers file-mode dry-runs', () => {
    for (const file of ['release-start.yml', 'release-continue.yml', 'release-decide.yml']) {
      expect(workflows[file]).toContain("vars.FLEET_CONTROL_ENABLED != 'true'");
      expect(workflows[file]).toContain('release records would vanish with the runner');
    }
    expect(workflows['release-rollback.yml']).toContain('inputs.dry_run == false');
    expect(workflows['release-continue.yml']).toContain("FLEET_CODE_DEPLOY: ${{ vars.FLEET_CODE_DEPLOY || 'branch' }}");
  });

  it('continues at the JSON record SHA, not at a newer main', () => {
    const text = workflows['release-continue.yml'];
    const status = text.indexOf('node scripts/fleet/rollout.mjs --status --json');
    const checkout = text.indexOf('git checkout --detach "$RELEASE_SHA"');
    const install = text.indexOf('npm ci --ignore-scripts', checkout);
    const release = text.indexOf('node scripts/fleet/rollout.mjs --continue');
    expect(status).toBeGreaterThan(-1);
    expect(checkout).toBeGreaterThan(status);
    expect(install).toBeGreaterThan(checkout);
    expect(release).toBeGreaterThan(install);
  });

  it('makes rollback dry-run by default and applies only when explicitly disabled', () => {
    const text = workflows['release-rollback.yml'];
    expect(text).toMatch(/dry_run:\n\s+description:.*\n\s+required: true\n\s+type: boolean\n\s+default: true/);
    expect(text).toContain('if [ "$DRY_RUN" = "false" ]; then args+=(--apply); fi');
    expect(text).not.toContain('Promote earlier');
  });
});

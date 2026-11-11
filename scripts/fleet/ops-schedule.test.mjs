/**
 * Offline checks for the fleet routine scheduler and its workflow, using synthetic jobs and fakes.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { JOB_TABLE, jobsForSlot, parseOpsArguments, runOpsSchedule } from './ops-schedule.mjs';

const syntheticJob = (name, slot = 'daily') => ({
  slot,
  name,
  command: ['node', `scripts/fleet/${name}.mjs`],
  needs: [],
  exists: `scripts/fleet/${name}.mjs`,
});

describe('routine job table', () => {
  it('assigns the six commands to their slots and names their script paths and environment needs', () => {
    expect(JOB_TABLE.map(({ slot, name, command, exists }) => ({ slot, name, command, exists }))).toEqual([
      {
        slot: 'hourly', name: 'ai-report',
        command: ['node', 'scripts/fleet/ai-report.mjs', '--alert', '--send'],
        exists: 'scripts/fleet/ai-report.mjs',
      },
      {
        slot: 'daily', name: 'billing-report', command: ['node', 'scripts/fleet/billing-report.mjs'],
        exists: 'scripts/fleet/billing-report.mjs',
      },
      {
        slot: 'daily', name: 'backup-nightly', command: ['node', 'scripts/fleet/backup-nightly.mjs', '--apply'],
        exists: 'scripts/fleet/backup-nightly.mjs',
      },
      {
        slot: 'weekly', name: 'defaults-report', command: ['node', 'scripts/fleet/defaults-report.mjs'],
        exists: 'scripts/fleet/defaults-report.mjs',
      },
      {
        slot: 'monthly', name: 'inventory', command: ['node', 'scripts/fleet/inventory.mjs', '--out', '<tmp>'],
        exists: 'scripts/fleet/inventory.mjs',
      },
      {
        slot: 'monthly', name: 'costs', command: ['node', 'scripts/fleet/costs.mjs', '--month', '<previous month>'],
        exists: 'scripts/fleet/costs.mjs',
      },
    ]);
    for (const job of JOB_TABLE) expect(Array.isArray(job.needs)).toBe(true);
    expect(JOB_TABLE[0].needs).toEqual(['SUPABASE_ACCESS_TOKEN', 'RESEND_API_KEY', 'FLEET_ONCALL_EMAIL']);
    expect(JOB_TABLE.find((job) => job.name === 'backup-nightly').needs).toContain('FLEET_BACKUPS_ENABLED');
  });

  it('fills the monthly temporary output and previous UTC month across a year boundary', () => {
    const jobs = jobsForSlot('monthly', {
      now: new Date('2026-01-01T00:30:00Z'),
      inventoryOut: '/tmp/fleet-ops-synthetic/inventory.md',
    });
    expect(jobs[0].command).toEqual([
      'node', 'scripts/fleet/inventory.mjs', '--out', '/tmp/fleet-ops-synthetic/inventory.md',
    ]);
    expect(jobs[1].command).toEqual(['node', 'scripts/fleet/costs.mjs', '--month', '2025-12']);
  });

  it('accepts only a named slot and the dry-run flag', () => {
    expect(parseOpsArguments(['--slot', 'weekly', '--dry-run'])).toEqual({ slot: 'weekly', dryRun: true, help: false });
    expect(() => parseOpsArguments(['--slot', 'yearly'])).toThrow('Usage:');
    expect(() => parseOpsArguments(['--slot'])).toThrow('Usage:');
  });
});

describe('routine job execution', () => {
  it('reports a missing script as not available yet and skips it without failing', async () => {
    const exec = vi.fn();
    const lines = [];
    const status = await runOpsSchedule({
      slot: 'daily', jobs: [syntheticJob('future-report')], exec,
      fileExists: () => false, log: (line) => lines.push(line),
    });
    expect(status).toBe(0);
    expect(exec).not.toHaveBeenCalled();
    expect(lines.join('\n')).toContain('future-report: not available yet; skipped');
    expect(lines.join('\n')).not.toContain('Failed jobs:');
  });

  it('runs every later job after a failure and exits 1 with the failed name', async () => {
    const calls = [];
    const lines = [];
    const exec = vi.fn((file, args, options, callback) => {
      calls.push({ file, args, options });
      callback(args[0].includes('failing') ? new Error('synthetic failure') : null);
    });
    const status = await runOpsSchedule({
      slot: 'daily', jobs: ['first', 'failing', 'last'].map((name) => syntheticJob(name)),
      env: {}, exec, fileExists: () => true, log: (line) => lines.push(line),
    });
    expect(status).toBe(1);
    expect(calls.map((call) => call.args[0])).toEqual([
      'scripts/fleet/first.mjs', 'scripts/fleet/failing.mjs', 'scripts/fleet/last.mjs',
    ]);
    for (const call of calls) {
      expect(call.file).toBe('node');
      expect(call.options.shell).toBe(false);
      expect(call.options.stdio).toBe('inherit');
    }
    expect(lines.at(-1)).toBe('Failed jobs: failing');
  });

  it('dry-runs available commands without executing them and leaves a disabled backup out', async () => {
    const exec = vi.fn();
    const lines = [];
    const status = await runOpsSchedule({
      slot: 'daily', dryRun: true, env: { FLEET_BACKUPS_ENABLED: '0' }, exec,
      fileExists: () => true, log: (line) => lines.push(line),
    });
    expect(status).toBe(0);
    expect(exec).not.toHaveBeenCalled();
    expect(lines.join('\n')).toContain('DRY RUN billing-report: node scripts/fleet/billing-report.mjs');
    expect(lines.join('\n')).toContain('backup-nightly: skipped (FLEET_BACKUPS_ENABLED is not 1)');
    expect(lines.join('\n')).not.toContain('DRY RUN backup-nightly:');
  });

  it('reports missing environment names without printing their values and continues', async () => {
    const missing = { ...syntheticJob('missing-env'), needs: ['SYNTHETIC_REQUIRED'] };
    const lines = [];
    const exec = vi.fn((file, args, options, callback) => callback(null));
    const status = await runOpsSchedule({
      slot: 'daily', jobs: [missing, syntheticJob('after-missing')],
      env: { SYNTHETIC_REQUIRED: '', SYNTHETIC_SECRET: 'synthetic-secret-value' },
      exec, fileExists: () => true, log: (line) => lines.push(line),
    });
    expect(status).toBe(1);
    expect(exec).toHaveBeenCalledTimes(1);
    expect(lines.join('\n')).toContain('missing required environment names: SYNTHETIC_REQUIRED');
    expect(lines.join('\n')).toContain('Failed jobs: missing-env');
    expect(lines.join('\n')).not.toContain('synthetic-secret-value');
  });
});

describe('fleet ops workflow', () => {
  const text = readFileSync('.github/workflows/fleet-ops-schedule.yml', 'utf8');

  it('is off at job level until the owner enables the repository variable', () => {
    expect(text).toMatch(/jobs:\n  routine:\n    if: vars\.FLEET_OPS_SCHEDULE_ENABLED == 'true'/);
    expect(text).toContain('permissions:\n  contents: read');
    expect(text).not.toContain('upload-artifact');
  });

  it('uses the release actor check as the first step for manual runs only', () => {
    expect(text).toMatch(/steps:\n      - name: Check release operator\n        if: github\.event_name == 'workflow_dispatch'/);
    expect(text).toContain('EXPECTED_ACTOR: ${{ vars.FLEET_ALLOWED_ACTOR }}');
    expect(text).toContain('TRIGGERING_ACTOR: ${{ github.triggering_actor }}');
    expect(text).toContain('[ "$GITHUB_ACTOR" != "$EXPECTED_ACTOR" ]');
    expect(text).toContain('[ "$TRIGGERING_ACTOR" != "$EXPECTED_ACTOR" ]');
    expect(text).toContain('only the allowed person may run releases');
  });

  it('maps every cron to its slot and serializes that slot without cancellation', () => {
    for (const cron of ['7 * * * *', '15 2 * * *', '0 5 * * 0', '0 6 1 * *']) {
      expect(text).toContain(`- cron: '${cron}'`);
      expect(text).toContain(`github.event.schedule == '${cron}'`);
    }
    for (const slot of ['hourly', 'daily', 'weekly', 'monthly']) expect(text).toContain(`- ${slot}`);
    expect(text).toContain('group: fleet-ops-${{');
    expect(text).toContain('cancel-in-progress: false');
    expect(text).toContain('run: node scripts/fleet/ops-schedule.mjs --slot "$FLEET_OPS_SLOT"');
  });

  it('passes the named repository secrets only through step environment variables', () => {
    const topLevel = text.split(/^jobs:/m)[0];
    for (const name of ['SUPABASE_ACCESS_TOKEN', 'RESEND_API_KEY', 'FLEET_CONTROL_REF', 'FLEET_ONCALL_EMAIL']) {
      expect(text).toContain(`${name}: \${{ secrets.${name} }}`);
      expect(topLevel).not.toContain(name);
    }
  });
});

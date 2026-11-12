/**
 * Offline checks for the two fleet report slots and their workflow, using synthetic jobs and fakes.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { JOB_TABLE, SLOTS, jobsForSlot, parseOpsArguments, runOpsSchedule } from './ops-schedule.mjs';

const syntheticJob = (name, slot = 'daily') => ({
  slot,
  name,
  command: ['node', `scripts/fleet/${name}.mjs`],
  needs: [],
  exists: `scripts/fleet/${name}.mjs`,
});

describe('routine job table', () => {
  it('keeps only the daily billing report and weekly defaults report', () => {
    expect(SLOTS).toEqual(['daily', 'weekly']);
    expect(JOB_TABLE.map(({ slot, name, command, exists, needs }) => ({ slot, name, command, exists, needs }))).toEqual([
      {
        slot: 'daily', name: 'billing-report', command: ['node', 'scripts/fleet/billing-report.mjs'],
        exists: 'scripts/fleet/billing-report.mjs', needs: ['SUPABASE_ACCESS_TOKEN'],
      },
      {
        slot: 'weekly', name: 'defaults-report', command: ['node', 'scripts/fleet/defaults-report.mjs'],
        exists: 'scripts/fleet/defaults-report.mjs', needs: ['SUPABASE_ACCESS_TOKEN'],
      },
    ]);
    expect(jobsForSlot('daily').map((job) => job.name)).toEqual(['billing-report']);
    expect(jobsForSlot('weekly').map((job) => job.name)).toEqual(['defaults-report']);
    expect(jobsForSlot('hourly')).toEqual([]);
    expect(jobsForSlot('monthly')).toEqual([]);
  });

  it('accepts only daily or weekly and the dry-run flag', () => {
    expect(parseOpsArguments(['--slot', 'weekly', '--dry-run'])).toEqual({ slot: 'weekly', dryRun: true, help: false });
    for (const slot of ['hourly', 'monthly', 'yearly']) {
      expect(() => parseOpsArguments(['--slot', slot])).toThrow('Usage:');
    }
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

  it('dry-runs available commands without executing them', async () => {
    const exec = vi.fn();
    const lines = [];
    const status = await runOpsSchedule({
      slot: 'daily', dryRun: true, env: {}, exec,
      fileExists: () => true, log: (line) => lines.push(line),
    });
    expect(status).toBe(0);
    expect(exec).not.toHaveBeenCalled();
    expect(lines.join('\n')).toContain('DRY RUN billing-report: node scripts/fleet/billing-report.mjs');
    expect(lines.join('\n')).not.toContain('backup-nightly');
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

  it('is gated by both the owner variable and the main branch', () => {
    expect(text).toContain("if: vars.FLEET_OPS_SCHEDULE_ENABLED == 'true' && github.ref == 'refs/heads/main'");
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

  it('schedules only daily and weekly slots and serializes each without cancellation', () => {
    for (const cron of ['15 2 * * *', '0 5 * * 0']) {
      expect(text).toContain(`- cron: '${cron}'`);
      expect(text).toContain(`github.event.schedule == '${cron}'`);
    }
    expect(text).not.toContain('7 * * * *');
    expect(text).not.toContain('0 6 1 * *');
    for (const removed of ['hourly', 'monthly', 'ai-report', 'backup-nightly', 'inventory', 'costs']) {
      expect(text).not.toContain(removed);
    }
    expect(text).toContain('group: fleet-ops-${{');
    expect(text).toContain('cancel-in-progress: false');
    expect(text).toContain('run: node scripts/fleet/ops-schedule.mjs --slot "$FLEET_OPS_SLOT"');
  });

  it('passes only the report credential through the step environment', () => {
    const topLevel = text.split(/^jobs:/m)[0];
    expect(text).toContain('SUPABASE_ACCESS_TOKEN: ${{ secrets.SUPABASE_ACCESS_TOKEN }}');
    expect(topLevel).not.toContain('SUPABASE_ACCESS_TOKEN');
    for (const name of ['RESEND_API_KEY', 'FLEET_ONCALL_EMAIL', 'FLEET_BACKUP_S3_BUCKET', 'FLEET_BACKUP_PUBLIC_KEY']) {
      expect(text).not.toContain(name);
    }
  });
});

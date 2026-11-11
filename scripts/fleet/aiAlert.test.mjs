import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { runAiReportCli } from './ai-report.mjs';
import { fleetAlertHash, fleetAlertStatePath } from './lib/fleetAlert.mjs';

const NOW = new Date('2026-11-11T10:00:00Z');
const actions = [
  { id: 'test:pause:translation', summary: 'test: translation paused for a key', step: 'restore the shared provider key, then run node scripts/fleet/provider-keys.mjs --check' },
  { id: 'test:unclassified', summary: 'test: 2 ledger rows not classified', step: 'node scripts/fleet/ai-billing.mjs recount --slug test' },
];
const capAction = {
  id: 'anthropic-organization-cap:80', summary: 'fleet: Anthropic month spend is 80.0% of the organization cap',
  step: 'raise the organization limit or tier in the Anthropic Console, or pause AI work',
};
const temporaryDirectories = [];
afterEach(() => {
  for (const path of temporaryDirectories.splice(0)) rmSync(path, { recursive: true, force: true });
});

function dependencies(fetchImpl, {
  exitCode = 1, items = actions, cap = { warn: false, trouble: false, month: '2026-11-01' }, stateFile, now = () => NOW,
} = {}) {
  const logs = [];
  const errors = [];
  const directory = mkdtempSync(join(tmpdir(), 'wassel-fleet-alert-test-'));
  temporaryDirectories.push(directory);
  const env = {
    FLEET_ONCALL_EMAIL: 'oncall@synthetic.test',
    FLEET_ALERT_FROM_EMAIL: 'Synthetic Wassel <alerts@synthetic.test>',
    RESEND_API_KEY: 'resend-secret-never-print',
    FLEET_ALERT_STATE_FILE: stateFile ?? join(directory, 'alert-state.json'),
  };
  return {
    logs, errors, env,
    options: {
      env, companies: [], fetchImpl, now,
      runReport: vi.fn(async ({ log, onAction, onCap }) => {
        log('synthetic: full report');
        for (const item of items) onAction(item);
        onCap(cap);
        return exitCode;
      }),
      log: (line) => logs.push(String(line)), error: (line) => errors.push(String(line)),
    },
  };
}

describe('fleet AI report email alerts', () => {
  it('sends the actionable subject and body once, then suppresses an unchanged problem set', async () => {
    const fetchImpl = vi.fn(async () => Response.json({ id: 'email_synthetic' }));
    const { logs, errors, options, env } = dependencies(fetchImpl);
    await expect(runAiReportCli(['--alert', '--send'], options)).resolves.toBe(1);
    expect(fetchImpl).toHaveBeenCalledOnce();
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe('https://api.resend.com/emails');
    expect(init.method).toBe('POST');
    expect(init.headers.Authorization).toBe(`Bearer ${env.RESEND_API_KEY}`);
    const body = JSON.parse(init.body);
    expect(body.from).toBe(env.FLEET_ALERT_FROM_EMAIL);
    expect(body.to).toEqual([env.FLEET_ONCALL_EMAIL]);
    expect(body.subject).toBe('Wassel AI: 2 items need action (test: translation paused for a key)');
    expect(body.text).toBe('Needs Wassel\n'
      + '- test: translation paused for a key — restore the shared provider key, then run node scripts/fleet/provider-keys.mjs --check\n'
      + '- test: 2 ledger rows not classified — node scripts/fleet/ai-billing.mjs recount --slug test\n\n'
      + 'Full report\nsynthetic: full report');
    expect(body.text).not.toContain('exited 1');
    expect(logs.join('\n')).toContain('Sent one fleet alert to oncall@synthetic.test');
    expect(errors).toEqual([]);
    expect(JSON.parse(readFileSync(env.FLEET_ALERT_STATE_FILE, 'utf8'))).toMatchObject({
      hash: fleetAlertHash(actions), lastSentAt: NOW.toISOString(),
    });

    await expect(runAiReportCli(['--alert', '--send'], options)).resolves.toBe(1);
    expect(fetchImpl).toHaveBeenCalledOnce();
    expect(logs.join('\n')).toContain('unchanged and the daily reminder is not due');
    expect([...logs, ...errors].join('\n')).not.toContain(env.RESEND_API_KEY);
  });

  it('sends one daily reminder even when the problem identities are unchanged', async () => {
    const fetchImpl = vi.fn(async () => Response.json({ id: 'email_synthetic' }));
    const first = dependencies(fetchImpl);
    await runAiReportCli(['--alert', '--send'], first.options);
    const later = dependencies(fetchImpl, {
      stateFile: first.env.FLEET_ALERT_STATE_FILE,
      now: () => new Date(NOW.getTime() + 24 * 60 * 60 * 1000),
    });
    await runAiReportCli(['--alert', '--send'], later.options);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    const state = JSON.parse(readFileSync(first.env.FLEET_ALERT_STATE_FILE, 'utf8'));
    expect(state.lastSentAt).toBe('2026-11-12T10:00:00.000Z');
  });

  it('sends when the set of problem identities changes, not only when its text changes', async () => {
    const fetchImpl = vi.fn(async () => Response.json({ id: 'email_synthetic' }));
    const first = dependencies(fetchImpl, { items: [actions[0]] });
    await runAiReportCli(['--alert', '--send'], first.options);
    const changed = dependencies(fetchImpl, {
      stateFile: first.env.FLEET_ALERT_STATE_FILE,
      items: [{ ...actions[0], summary: 'test: translation paused for a key; updated detail' }],
      now: () => new Date(NOW.getTime() + 60 * 60 * 1000),
    });
    await runAiReportCli(['--alert', '--send'], changed.options);
    expect(fetchImpl).toHaveBeenCalledOnce();
    const added = dependencies(fetchImpl, { stateFile: first.env.FLEET_ALERT_STATE_FILE, items: actions });
    await runAiReportCli(['--alert', '--send'], added.options);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('emails on the first 80% cap crossing although the report still exits 0', async () => {
    const fetchImpl = vi.fn(async () => Response.json({ id: 'email_synthetic' }));
    const { options, env } = dependencies(fetchImpl, {
      exitCode: 0, items: [capAction], cap: { warn: true, trouble: false, month: '2026-11-01' },
    });
    await expect(runAiReportCli(['--alert', '--send'], options)).resolves.toBe(0);
    expect(fetchImpl).toHaveBeenCalledOnce();
    const body = JSON.parse(fetchImpl.mock.calls[0][1].body);
    expect(body.subject).toBe('Wassel AI: 1 item needs action (fleet: Anthropic month spend is 80.0% of the organization cap)');
    expect(body.text).toContain('raise the organization limit or tier in the Anthropic Console, or pause AI work');
    expect(JSON.parse(readFileSync(env.FLEET_ALERT_STATE_FILE, 'utf8')).cap80Month).toBe('2026-11-01');
    await runAiReportCli(['--alert', '--send'], options);
    expect(fetchImpl).toHaveBeenCalledOnce();
  });

  it('sends separate emails as the cap escalates from 80% to 95% to paused', async () => {
    const fetchImpl = vi.fn(async () => Response.json({ id: 'email_synthetic' }));
    const at95 = { ...capAction, id: 'anthropic-organization-cap:95', summary: 'fleet: Anthropic month spend is 95.0% of the organization cap' };
    const paused = { id: 'anthropic-organization-cap:paused', summary: 'test: AI paused by the Anthropic organization spend cap', step: capAction.step };
    const stages = [
      { exitCode: 0, items: [capAction], cap: { warn: true, trouble: false, month: '2026-11-01' } },
      { exitCode: 1, items: [at95], cap: { warn: true, trouble: true, month: '2026-11-01' } },
      { exitCode: 1, items: [{ ...at95, summary: 'fleet: Anthropic month spend is 100.0% of the organization cap' }, paused], cap: { warn: true, trouble: true, month: '2026-11-01' } },
    ];
    let stateFile;
    for (let index = 0; index < stages.length; index += 1) {
      const current = dependencies(fetchImpl, { ...stages[index], stateFile });
      stateFile = current.env.FLEET_ALERT_STATE_FILE;
      await expect(runAiReportCli(['--alert', '--send'], current.options)).resolves.toBe(stages[index].exitCode);
      expect(fetchImpl).toHaveBeenCalledTimes(index + 1);
      expect(JSON.parse(readFileSync(stateFile, 'utf8')).hash).toBe(fleetAlertHash(stages[index].items));
    }
    const finalBody = JSON.parse(fetchImpl.mock.calls[2][1].body);
    expect(finalBody.subject).toContain('Wassel AI: 2 items need action');
    expect(finalBody.text).toContain('test: AI paused by the Anthropic organization spend cap');
  });

  it('sends without dedupe when no state file is configured', async () => {
    const fetchImpl = vi.fn(async () => Response.json({ id: 'email_synthetic' }));
    const { logs, options, env } = dependencies(fetchImpl);
    delete env.FLEET_ALERT_STATE_FILE;
    expect(fleetAlertStatePath(env)).toBeNull();
    await expect(runAiReportCli(['--alert', '--send'], options)).resolves.toBe(1);
    await expect(runAiReportCli(['--alert', '--send'], options)).resolves.toBe(1);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(logs.filter((line) => line === 'dedupe off: FLEET_ALERT_STATE_FILE not set')).toHaveLength(2);
  });

  it('prints a dry-run notice and never fetches or writes state without --send', async () => {
    const fetchImpl = vi.fn();
    const { logs, options, env } = dependencies(fetchImpl);
    await expect(runAiReportCli(['--alert'], options)).resolves.toBe(1);
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(logs.join('\n')).toContain('DRY RUN: would send one Resend email to oncall@synthetic.test');
    expect(logs.join('\n')).toContain('Wassel AI: 2 items need action');
    expect(logs.join('\n')).toContain('pass --send');
    expect(existsSync(env.FLEET_ALERT_STATE_FILE)).toBe(false);
  });

  it.each([
    { args: [], exitCode: 1 },
    { args: ['--alert'], exitCode: 0 },
  ])('does not send for $args with no alert actions and report exit $exitCode', async ({ args, exitCode }) => {
    const fetchImpl = vi.fn();
    const { options } = dependencies(fetchImpl, { exitCode, items: [] });
    await expect(runAiReportCli(args, options)).resolves.toBe(exitCode);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('does not send on a usage error', async () => {
    const fetchImpl = vi.fn();
    const { errors, options } = dependencies(fetchImpl);
    await expect(runAiReportCli(['--alert', '--org-cap-usd', 'invalid'], options)).resolves.toBe(2);
    expect(options.runReport).not.toHaveBeenCalled();
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(errors.join('\n')).toContain('must be a positive dollar amount');
  });

  it('keeps alert status off JSON stdout and preserves exit 1 when delivery fails', async () => {
    const fetchImpl = vi.fn(async () => Response.json({ error: 'provider-body-secret' }, { status: 500 }));
    const { logs, errors, options } = dependencies(fetchImpl);
    await expect(runAiReportCli(['--alert', '--send', '--json'], options)).resolves.toBe(1);
    expect(logs).toEqual(['synthetic: full report']);
    expect(errors.join('\n')).toContain('Resend returned HTTP 500');
    expect(errors.join('\n')).not.toContain('provider-body-secret');
    expect(errors.join('\n')).not.toContain(options.env.RESEND_API_KEY);
  });
});

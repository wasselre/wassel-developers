import { describe, expect, it, vi } from 'vitest';
import { runAiReportCli } from './ai-report.mjs';

const env = {
  FLEET_ONCALL_EMAIL: 'oncall@synthetic.test',
  FLEET_ALERT_FROM_EMAIL: 'Synthetic Wassel <alerts@synthetic.test>',
  RESEND_API_KEY: 'resend-secret-never-print',
};

function dependencies(fetchImpl, exitCode = 1) {
  const logs = [];
  const errors = [];
  return {
    logs,
    errors,
    options: {
      env,
      companies: [],
      fetchImpl,
      runReport: vi.fn(async ({ log }) => {
        log('synthetic: fleet action is required');
        return exitCode;
      }),
      log: (line) => logs.push(String(line)),
      error: (line) => errors.push(String(line)),
    },
  };
}

describe('fleet AI report email alerts', () => {
  it('sends one on-call email with the report when --alert --send exits 1', async () => {
    const fetchImpl = vi.fn(async () => Response.json({ id: 'email_synthetic' }));
    const { logs, errors, options } = dependencies(fetchImpl);
    await expect(runAiReportCli(['--alert', '--send'], options)).resolves.toBe(1);
    expect(options.runReport).toHaveBeenCalledOnce();
    expect(fetchImpl).toHaveBeenCalledOnce();
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe('https://api.resend.com/emails');
    expect(init.method).toBe('POST');
    expect(init.headers.Authorization).toBe(`Bearer ${env.RESEND_API_KEY}`);
    const body = JSON.parse(init.body);
    expect(body).toEqual({
      from: env.FLEET_ALERT_FROM_EMAIL,
      to: [env.FLEET_ONCALL_EMAIL],
      subject: 'Wassel AI fleet report needs attention',
      text: 'The Wassel fleet AI report exited 1.\n\nsynthetic: fleet action is required',
    });
    expect(logs.join('\n')).toContain('Sent one fleet alert to oncall@synthetic.test');
    expect(errors).toEqual([]);
    expect([...logs, ...errors].join('\n')).not.toContain(env.RESEND_API_KEY);
  });

  it('prints a dry-run notice and never fetches without --send', async () => {
    const fetchImpl = vi.fn();
    const { logs, options } = dependencies(fetchImpl);
    await expect(runAiReportCli(['--alert'], options)).resolves.toBe(1);
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(logs.join('\n')).toContain('DRY RUN: would send one Resend email to oncall@synthetic.test');
    expect(logs.join('\n')).toContain('pass --send');
  });

  it.each([
    { args: [], exitCode: 1 },
    { args: ['--alert'], exitCode: 0 },
  ])('does not send for $args with report exit $exitCode', async ({ args, exitCode }) => {
    const fetchImpl = vi.fn();
    const { options } = dependencies(fetchImpl, exitCode);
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
    expect(logs).toEqual(['synthetic: fleet action is required']);
    expect(errors.join('\n')).toContain('Resend returned HTTP 500');
    expect(errors.join('\n')).not.toContain('provider-body-secret');
    expect(errors.join('\n')).not.toContain(env.RESEND_API_KEY);
  });
});

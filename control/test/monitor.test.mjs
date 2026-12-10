// Offline monitor, delivery, token and schedule checks with synthetic companies and fake refs only.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { publicHealth, runMonitor, runWeekly } from '../supabase/functions/fleet-monitor/run.mjs';
import {
  createResendSender, deliver, formatAlert, todayDeliveryOpen, weeklySummary,
} from '../supabase/functions/fleet-monitor/deliver.mjs';
import {
  makeMonitorToken, monitorHashSql, monitorTokenHash, provisionMonitorToken, verifyMonitorToken,
} from '../../scripts/fleet/lib/monitor.mjs';
import { main as monitorTokenCli } from '../../scripts/fleet/monitor-token.mjs';

const NOW = new Date('2026-11-12T12:00:00Z');
const COMPANIES = {
  one: {
    slug: 'synthetic-one', ref: 'fakeabcdefghijklmnop1', status: 'active', ring: 'test',
    origin: 'https://synthetic-one.example.test', versionOrigin: 'https://version-one.example.test',
  },
  two: {
    slug: 'synthetic-two', ref: 'fakeqrstuvwxyzabcdef2', status: 'active', ring: 'rest',
    origin: 'https://synthetic-two.example.test',
  },
};
const REGISTRY = { companies: COMPANIES };
const healthy = () => ({
  ok: true, blocked: 0,
  whatsapp: { byState: { WORKING: 1 }, downSince: [] },
  wallet: { balance: 50, daysLeft: 5 }, disk: { usedPct: 50 }, roles: { failed: 0 },
});

function harness() {
  const state = {
    now: NOW,
    readings: { 'synthetic-one': healthy(), 'synthetic-two': healthy() },
    public: Object.fromEntries(Object.keys(COMPANIES).map((key) => [COMPANIES[key].slug, {
      '/api/version': { ok: true, status: 200 }, '/': { ok: true, status: 200 },
    }])),
    context: {
      releaseStopped: false,
      companies: Object.fromEntries(Object.values(COMPANIES).map((company) => [company.slug, {
        backupLastOk: true, backupLastAt: '2026-11-12T01:00:00Z',
      }])),
    },
    alerts: new Map(), nextId: 1,
    raised: [], resolved: [], delivered: [], records: [], marked: [], failed: [],
  };
  const updateChannels = (alert, channels) => {
    const detail = { ...alert.detail };
    if (channels.length) detail.failedChannels = [...channels];
    else delete detail.failedChannels;
    return { ...alert, detail };
  };
  const deps = {
    registry: REGISTRY,
    now: () => state.now,
    monitorContext: vi.fn(async () => state.context),
    tokens: vi.fn(async (slug) => `synthetic-token-for-${slug}`),
    fetchMonitor: vi.fn(async (company) => state.readings[company.slug]),
    fetchPublic: vi.fn(async (company, path) => state.public[company.slug][path]),
    record: vi.fn(async (slug, source, ok, reading) => { state.records.push({ slug, source, ok, reading }); }),
    raise: vi.fn(async (slug, rule, level, detail) => {
      state.raised.push({ slug, rule, level, detail });
      const key = `${slug ?? '*'}:${rule}`;
      const previous = state.alerts.get(key);
      const id = previous?.id ?? state.nextId++;
      const due = !previous?.lastSentAt || state.now.getTime() - previous.lastSentAt >= 4 * 60 * 60 * 1000;
      const savedDetail = {
        ...detail,
        ...(previous?.detail?.failedChannels ? { failedChannels: previous.detail.failedChannels } : {}),
      };
      state.alerts.set(key, { id, lastSentAt: previous?.lastSentAt ?? null, detail: savedDetail });
      return { id, sendDue: due, detail: savedDetail };
    }),
    resolve: vi.fn(async (slug, rule) => {
      state.resolved.push({ slug, rule });
      state.alerts.delete(`${slug ?? '*'}:${rule}`);
    }),
    deliver: vi.fn(async (alert) => { state.delivered.push(alert); return { sent: true, complete: true, failedChannels: [] }; }),
    markSent: vi.fn(async (id, failedChannels = []) => {
      state.marked.push(id);
      for (const [key, alert] of state.alerts) {
        if (alert.id === id) state.alerts.set(key, updateChannels({ ...alert, lastSentAt: state.now.getTime() }, failedChannels));
      }
    }),
    recordFailure: vi.fn(async (id, failedChannels) => {
      state.failed.push({ id, failedChannels });
      for (const [key, alert] of state.alerts) if (alert.id === id) state.alerts.set(key, updateChannels(alert, failedChannels));
    }),
  };
  return { state, deps, run: () => runMonitor(deps) };
}

describe('fleet monitor run', () => {
  it('missing tokens with healthy public apps raises only monitor_unreachable', async () => {
    const { state, deps, run } = harness();
    deps.tokens.mockResolvedValue(null);
    await run();

    expect(state.raised.map((entry) => entry.rule)).toEqual(['monitor_unreachable', 'monitor_unreachable']);
    expect(state.raised.some((entry) => entry.rule === 'company_down')).toBe(false);
    expect(state.raised.some((entry) => entry.rule === 'all_down')).toBe(false);
    expect(state.delivered.map((entry) => entry.rule)).toEqual(['monitor_unreachable', 'monitor_unreachable']);
  });

  it('requires a version SHA and a successful sign-in response, never merely a non-5xx status', () => {
    const origin = 'https://synthetic-one.example.test';
    expect(publicHealth('/api/version', origin, { status: 200, body: { sha: 'abc123' } })).toBe(true);
    expect(publicHealth('/api/version', origin, { status: 200, body: { sha: ' ' } })).toBe(false);
    expect(publicHealth('/api/version', origin, { status: 200, body: {} })).toBe(false);
    expect(publicHealth('/api/version', origin, { status: 402, body: { sha: 'abc123' } })).toBe(false);
    expect(publicHealth('/api/version', origin, { status: 404, body: { sha: 'abc123' } })).toBe(false);
    expect(publicHealth('/', origin, { status: 204 })).toBe(true);
    expect(publicHealth('/', origin, { status: 402 })).toBe(false);
    expect(publicHealth('/', origin, { status: 404 })).toBe(false);
    expect(publicHealth('/', origin, { status: 302, location: '/auth/sign-in' })).toBe(true);
    expect(publicHealth('/', origin, { status: 302, location: 'https://other.example.test/' })).toBe(false);
    expect(publicHealth('/', origin, { status: 302 })).toBe(false);
  });

  it('company_down requires both public endpoints to fail', async () => {
    const { state, run } = harness();
    state.public['synthetic-one']['/api/version'] = { ok: false, status: 503 };
    state.public['synthetic-one']['/'] = { ok: true, status: 200 };
    await run();
    expect(state.raised.some((entry) => entry.rule === 'company_down')).toBe(false);

    state.public['synthetic-one']['/'] = { ok: false, status: 404 };
    await run();
    expect(state.raised).toContainEqual(expect.objectContaining({ slug: 'synthetic-one', rule: 'company_down' }));
  });

  it('raises urgent all_down when every company answers 402 even when monitors answer', async () => {
    const { state, run } = harness();
    for (const company of Object.values(COMPANIES)) {
      state.public[company.slug]['/api/version'] = { ok: false, status: 402 };
      state.public[company.slug]['/'] = { ok: false, status: 402 };
    }
    await run();
    expect(state.raised).toContainEqual(expect.objectContaining({ slug: null, rule: 'all_down', level: 'urgent' }));
    expect(state.delivered).toContainEqual(expect.objectContaining({ slug: null, rule: 'all_down', level: 'urgent' }));
  });

  it('raises one fleet release alert and uses per-company nightly-backup context', async () => {
    const { state, run } = harness();
    state.context.releaseStopped = true;
    state.context.companies['synthetic-one'].backupLastOk = false;
    state.readings['synthetic-one'].backup = { lastOk: true };
    await run();
    expect(state.raised.filter((entry) => entry.rule === 'release_stopped')).toEqual([
      expect.objectContaining({ slug: null, rule: 'release_stopped' }),
    ]);
    expect(state.raised).toContainEqual(expect.objectContaining({ slug: 'synthetic-one', rule: 'backup_failed' }));
  });

  it('marks sent only after delivery and throttles the next four hours', async () => {
    const { state, deps, run } = harness();
    deps.tokens.mockImplementation(async (slug) => slug === 'synthetic-one' ? null : 'synthetic-token');
    await run();
    expect(state.marked).toHaveLength(1);
    state.now = new Date('2026-11-12T15:59:59Z');
    await run();
    expect(state.delivered.filter((entry) => entry.rule === 'monitor_unreachable')).toHaveLength(1);
  });

  it('an email sender failure is retried fifteen minutes later because nothing was marked sent', async () => {
    const { state, deps, run } = harness();
    deps.tokens.mockImplementation(async (slug) => slug === 'synthetic-one' ? null : 'synthetic-token');
    const sendEmail = vi.fn().mockRejectedValueOnce(new Error('synthetic email failure')).mockResolvedValue({ id: 'synthetic-id' });
    deps.deliver.mockImplementation(async (alert) => {
      state.delivered.push(alert);
      return deliver(alert, {
        sendEmail,
        settings: {
          alert_email_enabled: 'on', alert_email_from: 'fleet@example.test', alert_email_to: 'ops@example.test',
        },
        now: () => state.now,
        log: () => {},
      });
    });
    await run();
    expect(state.marked).toHaveLength(0);
    expect(state.failed[0].failedChannels).toEqual(['email']);
    state.now = new Date('2026-11-12T12:15:00Z');
    await run();
    expect(sendEmail).toHaveBeenCalledTimes(2);
    expect(state.marked).toHaveLength(1);
  });

  it('marks email success with WhatsApp failed, then repeats on every channel after four hours', async () => {
    const { state, deps, run } = harness();
    state.readings['synthetic-one'].roles.failed = 1;
    const sendEmail = vi.fn(async () => ({ id: 'synthetic-id' }));
    let sendWhatsApp = null;
    deps.deliver.mockImplementation(async (alert) => {
      state.delivered.push(alert);
      return deliver(alert, {
        sendEmail, sendWhatsApp,
        settings: {
          alert_email_enabled: 'on', alert_email_from: 'fleet@example.test', alert_email_to: 'ops@example.test',
          alert_whatsapp_enabled: 'on',
        },
        now: () => state.now,
        log: () => {},
      });
    });
    for (const time of ['2026-11-12T12:00:00Z', '2026-11-12T12:15:00Z', '2026-11-12T12:30:00Z']) {
      state.now = new Date(time);
      await run();
    }
    expect(sendEmail).toHaveBeenCalledTimes(1);
    expect(state.delivered.filter((entry) => entry.rule === 'role_check_failed')).toHaveLength(1);
    expect(state.marked).toHaveLength(1);
    expect(state.alerts.get('synthetic-one:role_check_failed').detail.failedChannels).toEqual(['whatsApp']);

    sendWhatsApp = vi.fn(async () => {});
    state.now = new Date('2026-11-12T16:01:00Z');
    await run();
    expect(sendWhatsApp).toHaveBeenCalledTimes(1);
    // The 4-hour repeat goes to every channel, so the urgent email is repeated too (BW2-16).
    expect(sendEmail).toHaveBeenCalledTimes(2);
    expect(state.delivered.at(-1).detail.failedChannels).toEqual(['whatsApp']);
    expect(state.alerts.get('synthetic-one:role_check_failed').detail.failedChannels).toBeUndefined();
  });

  it('keeps repeating the urgent email every four hours while WhatsApp keeps failing (BW2-16)', async () => {
    const { state, deps, run } = harness();
    state.readings['synthetic-one'].roles.failed = 1;
    const sendEmail = vi.fn(async () => ({ id: 'synthetic-id' }));
    deps.deliver.mockImplementation(async (alert) => {
      state.delivered.push(alert);
      return deliver(alert, {
        sendEmail, sendWhatsApp: null,
        settings: {
          alert_email_enabled: 'on', alert_email_from: 'fleet@example.test', alert_email_to: 'ops@example.test',
          alert_whatsapp_enabled: 'on',
        },
        now: () => state.now,
        log: () => {},
      });
    });
    for (const time of ['2026-11-12T12:00:00Z', '2026-11-12T12:15:00Z', '2026-11-12T16:01:00Z', '2026-11-12T16:16:00Z', '2026-11-12T20:02:00Z']) {
      state.now = new Date(time);
      await run();
    }
    // Sent at 12:00, repeated at 16:01 and 20:02; nothing in between.
    expect(sendEmail).toHaveBeenCalledTimes(3);
    expect(state.alerts.get('synthetic-one:role_check_failed').detail.failedChannels).toEqual(['whatsApp']);
  });

  it('a held alert remains due and is not marked sent', async () => {
    const { state, deps, run } = harness();
    deps.tokens.mockImplementation(async (slug) => slug === 'synthetic-one' ? null : 'synthetic-token');
    deps.deliver.mockImplementation(async (alert) => {
      state.delivered.push(alert);
      return { sent: false, complete: false, held: true };
    });
    await run();
    state.now = new Date('2026-11-12T12:15:00Z');
    await run();
    expect(state.marked).toHaveLength(0);
    expect(deps.deliver.mock.calls.filter(([alert]) => alert.rule === 'monitor_unreachable')).toHaveLength(2);
  });
});

describe('alert delivery', () => {
  const alert = {
    slug: 'synthetic-one', rule: 'company_down', level: 'today', detail: {}, at: NOW.toISOString(),
  };
  const emailSettings = {
    alert_email_enabled: 'on', alert_email_from: 'fleet@example.test', alert_email_to: 'ops@example.test',
    alert_whatsapp_enabled: 'off',
  };

  it('holds today alerts outside Sunday–Thursday 08:00–18:00 Asia/Riyadh', async () => {
    expect(todayDeliveryOpen('2026-11-12T04:59:59Z')).toBe(false);
    expect(todayDeliveryOpen('2026-11-12T05:00:00Z')).toBe(true);
    expect(todayDeliveryOpen('2026-11-12T14:59:59Z')).toBe(true);
    expect(todayDeliveryOpen('2026-11-12T15:00:00Z')).toBe(false);
    expect(todayDeliveryOpen('2026-11-13T10:00:00Z')).toBe(false);
    expect(todayDeliveryOpen('2026-11-15T05:00:00Z')).toBe(true);

    const sendEmail = vi.fn();
    const held = await deliver({ ...alert, at: '2026-11-13T06:00:00Z' }, { sendEmail, settings: emailSettings });
    expect(held).toMatchObject({ sent: false, held: true, email: false });
    expect(sendEmail).not.toHaveBeenCalled();
    const opened = await deliver({ ...alert, at: '2026-11-15T05:00:00Z' }, { sendEmail, settings: emailSettings });
    expect(opened).toMatchObject({ sent: true, complete: true, held: false, email: true });
    expect(sendEmail).toHaveBeenCalledOnce();
  });

  it('urgent alerts go immediately and a missing WhatsApp sender is logged, never reported sent', async () => {
    const sendEmail = vi.fn();
    const sendWhatsApp = vi.fn();
    const log = vi.fn();
    const result = await deliver({ ...alert, level: 'urgent', at: '2026-11-13T06:00:00Z' }, {
      sendEmail, settings: { ...emailSettings, alert_whatsapp_enabled: 'on' }, log,
    });
    expect(sendEmail).toHaveBeenCalledOnce();
    expect(sendWhatsApp).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalledWith('WhatsApp sender not available');
    expect(result).toMatchObject({
      sent: true, complete: false, email: true, whatsApp: false,
      failedChannels: ['whatsApp'], error: 'WhatsApp sender not available',
    });

    const alone = await deliver({ ...alert, level: 'urgent' }, {
      settings: { alert_email_enabled: 'off', alert_whatsapp_enabled: 'on' }, log,
    });
    expect(alone).toMatchObject({ sent: false, complete: false, whatsApp: false });
  });

  it('uses the Arabic brand وصل and Western digits', async () => {
    const message = formatAlert({ ...alert, rule: 'line_down' });
    expect(message.text).toContain('وصل');
    expect(message.text).toContain('30');
    expect(message.text).not.toContain('واصل');
    expect(message.text).not.toMatch(/[٠-٩]/);
  });

  it('weekly mode builds all sections and sends exactly one email through deliver', async () => {
    const report = {
      alerts: [{ ...alert, rule: 'disk_high', level: 'weekly' }],
      costs: [{ slug: 'synthetic-one', amountUsd: 20 }],
      unknownInventory: [{ provider: 'synthetic', kind: 'account', name: 'unknown-one' }],
      staleRestores: [{ slug: 'synthetic-one', lastAt: '2026-10-01T00:00:00Z' }],
    };
    const text = weeklySummary(report, { now: NOW });
    expect(text).toContain('20.00');
    expect(text).toContain('unknown-one');
    expect(text).toContain('35 days');
    expect(text).toContain('42 days');
    expect(text).not.toMatch(/[٠-٩]/);

    const sendEmail = vi.fn();
    const sendWhatsApp = vi.fn();
    const result = await runWeekly({
      weeklyContext: async () => report,
      now: () => NOW,
      deliver: (weeklyAlert) => deliver(weeklyAlert, {
        sendEmail, sendWhatsApp,
        settings: { ...emailSettings, alert_whatsapp_enabled: 'on' },
      }),
    });
    expect(sendEmail).toHaveBeenCalledOnce();
    expect(sendWhatsApp).not.toHaveBeenCalled();
    expect(sendEmail.mock.calls[0][0].text).toBe(text);
    expect(result.delivery).toMatchObject({ sent: true, email: true, whatsApp: false });
  });

  it('weekly alerts are still collected rather than sent individually', async () => {
    const sendEmail = vi.fn();
    const result = await deliver({ ...alert, rule: 'disk_high', level: 'weekly' }, { sendEmail, settings: emailSettings });
    expect(sendEmail).not.toHaveBeenCalled();
    expect(result.weekly).toContain('استخدام القرص مرتفع');
  });

  it('uses the documented Resend request headers and response id through a fake fetch', async () => {
    const fetchImpl = vi.fn(async () => Response.json({ id: '49a3999c-0ce1-4ea6-ab68-afcd6dc2e794' }));
    const send = createResendSender({ fetchImpl, apiKey: 're_xxxxxxxxx' });
    await expect(send({
      from: 'Synthetic <fleet@example.test>', to: ['ops@example.test'], subject: 'Synthetic', text: 'Synthetic text',
    })).resolves.toEqual({ id: '49a3999c-0ce1-4ea6-ab68-afcd6dc2e794' });
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe('https://api.resend.com/emails');
    expect(init.headers).toMatchObject({
      Authorization: 'Bearer re_xxxxxxxxx', 'Content-Type': 'application/json', 'User-Agent': 'wassel-fleet/1.0',
    });
  });
});

describe('monitor token tool', () => {
  async function boundVaultDb(ref = COMPANIES.one.ref) {
    const db = new PGlite();
    await db.exec(`
      CREATE SCHEMA fleet;
      CREATE TABLE fleet.identity(ref text PRIMARY KEY, bound_at timestamptz DEFAULT now());
      INSERT INTO fleet.identity(ref) VALUES ('${ref}');
      CREATE SCHEMA vault;
      CREATE TABLE vault.secrets(
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text UNIQUE, secret text NOT NULL
      );
      CREATE VIEW vault.decrypted_secrets AS SELECT id, name FROM vault.secrets;
      CREATE FUNCTION vault.create_secret(text, text, text) RETURNS uuid LANGUAGE sql AS $$
        INSERT INTO vault.secrets(name, secret) VALUES ($2, $1) RETURNING id
      $$;
      CREATE FUNCTION vault.update_secret(uuid, text) RETURNS void LANGUAGE sql AS $$
        UPDATE vault.secrets SET secret = $2 WHERE id = $1
      $$;
    `);
    return db;
  }

  it('writes nothing and prints neither token nor hash in dry-run', async () => {
    const random = () => Buffer.alloc(32, 7);
    const token = makeMonitorToken(random);
    const hash = monitorTokenHash(token);
    const writeControl = vi.fn();
    const writeCompany = vi.fn();
    const lines = [];
    const result = await monitorTokenCli(['--slug', 'synthetic-one'], {
      registry: REGISTRY, env: {}, random, writeControl, writeCompany, log: (line) => lines.push(line),
    });
    expect(result).toEqual({ slug: 'synthetic-one', changed: false });
    expect(writeControl).not.toHaveBeenCalled();
    expect(writeCompany).not.toHaveBeenCalled();
    expect(lines.join('\n')).not.toContain(token);
    expect(lines.join('\n')).not.toContain(hash);
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(hash).toMatch(/^[a-f0-9]{64}$/);
  });

  it('applies only the token to control and only its hash to the company through injected writers', async () => {
    const random = () => Buffer.alloc(32, 7);
    const writeControl = vi.fn();
    const writeCompany = vi.fn();
    const lines = [];
    await provisionMonitorToken({
      slug: 'synthetic-one', registry: REGISTRY, apply: true,
      env: { FLEET_ALLOW_PROVIDER_WRITES: '1' }, random, writeControl, writeCompany,
      log: (line) => lines.push(line),
    });
    const control = writeControl.mock.calls[0][0];
    const company = writeCompany.mock.calls[0][0];
    expect(control.name).toBe('monitor/synthetic-one');
    expect(company.name).toBe('fleet_monitor_token_sha256');
    expect(company.hash).toBe(monitorTokenHash(control.token));
    expect(company).not.toHaveProperty('token');
    expect(lines.join('\n')).not.toContain(control.token);
  });

  it('uses the explicitly selected or environment-selected registry source', async () => {
    const readRegistry = vi.fn(async () => REGISTRY);
    const registryRun = vi.fn();
    const options = {
      env: {}, readRegistry, registryRun, random: () => Buffer.alloc(32, 7), log: () => {},
    };
    await monitorTokenCli(['--slug', 'synthetic-one', '--registry', 'control'], options);
    expect(readRegistry).toHaveBeenLastCalledWith(expect.objectContaining({
      source: 'control', run: registryRun, allowFileFallback: false,
    }));
    options.env = { FLEET_REGISTRY: 'control' };
    await monitorTokenCli(['--slug', 'synthetic-one'], options);
    expect(readRegistry).toHaveBeenLastCalledWith(expect.objectContaining({ source: 'control' }));
    expect(readRegistry).toHaveBeenCalledTimes(2);
  });

  it('verifies an installed token at versionOrigin without logging the token or response values', async () => {
    const random = () => Buffer.alloc(32, 7);
    const token = makeMonitorToken(random);
    const writeControl = vi.fn();
    const writeCompany = vi.fn();
    const lines = [];
    const fetchImpl = vi.fn(async () => Response.json({
      ok: true, version: 'synthetic-version', detail: { secret: 'response-body-secret' },
    }));
    const result = await monitorTokenCli(['--slug', 'synthetic-one', '--apply', '--verify'], {
      registry: REGISTRY, env: { FLEET_ALLOW_PROVIDER_WRITES: '1' }, random,
      writeControl, writeCompany, fetchImpl, log: (line) => lines.push(line),
    });
    expect(result).toMatchObject({ slug: 'synthetic-one', changed: true, verified: true });
    expect(result.responseKeys).toEqual(['ok', 'version', 'detail']);
    expect(fetchImpl).toHaveBeenCalledWith('https://version-one.example.test/api/fleet/monitor', expect.objectContaining({
      method: 'GET', headers: expect.objectContaining({ Authorization: `Bearer ${token}` }),
    }));
    expect(lines.join('\n')).toContain('response keys: ok, version, detail');
    expect(lines.join('\n')).not.toContain(token);
    expect(lines.join('\n')).not.toContain('synthetic-version');
    expect(lines.join('\n')).not.toContain('response-body-secret');
  });

  it('rejects a non-200 or invalid verification answer without exposing its body', async () => {
    const input = { company: COMPANIES.two, token: 'synthetic-monitor-token' };
    const statusError = await verifyMonitorToken({
      ...input, fetchImpl: async () => Response.json({ error: 'provider-body-secret' }, { status: 503 }),
    }).catch((error) => error);
    expect(statusError.message).toContain('HTTP 503');
    expect(statusError.message).not.toContain('provider-body-secret');
    const shapeError = await verifyMonitorToken({
      ...input, fetchImpl: async () => Response.json({ ok: false, detail: 'provider-body-secret' }),
    }).catch((error) => error);
    expect(shapeError.message).toContain('ok=true');
    expect(shapeError.message).not.toContain('provider-body-secret');
  });

  it('emits one guarded hash statement and writes only the mode-0600 token file', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'monitor-token-test-'));
    const db = await boundVaultDb();
    const random = () => Buffer.alloc(32, 7);
    const token = makeMonitorToken(random);
    const hash = monitorTokenHash(token);
    const tokenOut = join(dir, 'monitor-token');
    const writeControl = vi.fn();
    const writeCompany = vi.fn();
    const lines = [];
    try {
      const result = await monitorTokenCli([
        '--slug', 'synthetic-one', '--emit-hash-sql', '--token-out', tokenOut,
      ], {
        registry: REGISTRY, env: {}, random, writeControl, writeCompany, log: (line) => lines.push(line),
      });
      expect(result).toEqual({ slug: 'synthetic-one', changed: true, emitted: true });
      expect(writeControl).not.toHaveBeenCalled();
      expect(writeCompany).not.toHaveBeenCalled();
      expect(readFileSync(tokenOut, 'utf8')).toBe(token);
      // Windows keeps no Unix permission bits (a file reads as 0666); the 0600 promise is checked where it exists.
      if (process.platform !== 'win32') expect(statSync(tokenOut).mode & 0o777).toBe(0o600);
      expect(lines).toHaveLength(1);
      const plan = JSON.parse(lines[0]);
      expect(plan.ref).toBe(COMPANIES.one.ref);
      expect(plan.steps).toHaveLength(1);
      expect(plan.steps[0].sql).toContain('fleet.identity');
      expect(plan.steps[0].sql).toContain(COMPANIES.one.ref);
      expect(plan.steps[0].sql).toContain(hash);
      expect(plan.steps[0].sql).not.toContain(token);

      await db.exec(plan.steps[0].sql);
      expect((await db.query('SELECT name, secret FROM vault.secrets')).rows).toEqual([
        { name: 'fleet_monitor_token_sha256', secret: hash },
      ]);
      const replacement = '0'.repeat(64);
      await db.exec(monitorHashSql({ company: COMPANIES.one, hash: replacement }));
      expect((await db.query('SELECT count(*)::int AS count, min(secret) AS secret FROM vault.secrets')).rows).toEqual([
        { count: 1, secret: replacement },
      ]);
      expect(lines.join('\n')).not.toContain(token);
    } finally {
      await db.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('can emit the hash while storing the plaintext only through the control writer', async () => {
    const writeControl = vi.fn();
    const writeCompany = vi.fn();
    const lines = [];
    await monitorTokenCli(['--slug', 'synthetic-one', '--emit-hash-sql', '--apply'], {
      registry: REGISTRY, env: { FLEET_ALLOW_PROVIDER_WRITES: '1' }, random: () => Buffer.alloc(32, 7),
      writeControl, writeCompany, log: (line) => lines.push(line),
    });
    expect(writeControl).toHaveBeenCalledOnce();
    expect(writeCompany).not.toHaveBeenCalled();
    const control = writeControl.mock.calls[0][0];
    const plan = JSON.parse(lines[0]);
    expect(plan.steps[0].sql).toContain(monitorTokenHash(control.token));
    expect(lines.join('\n')).not.toContain(control.token);
  });

  it('refuses customer companies, unsafe token paths and emission without a token destination', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'monitor-token-refusal-'));
    const writeControl = vi.fn();
    const writeCompany = vi.fn();
    const writeToken = vi.fn();
    const options = {
      registry: REGISTRY, env: {}, random: () => Buffer.alloc(32, 7),
      writeControl, writeCompany, writeToken, log: () => {},
    };
    try {
      await expect(monitorTokenCli([
        '--slug', 'synthetic-two', '--emit-hash-sql', '--token-out', join(dir, 'customer-token'),
      ], options)).rejects.toThrow('only targets a test company');
      await expect(monitorTokenCli([
        '--slug', 'synthetic-one', '--emit-hash-sql', '--token-out', join(dir, '.fleet', 'token'),
      ], options)).rejects.toThrow('must not be under .fleet');
      await expect(monitorTokenCli([
        '--slug', 'synthetic-one', '--emit-hash-sql',
      ], options)).rejects.toThrow('needs --token-out');
      expect(writeControl).not.toHaveBeenCalled();
      expect(writeCompany).not.toHaveBeenCalled();
      expect(writeToken).not.toHaveBeenCalled();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('refuses the emitted hash write on an unbound or wrong-project database', async () => {
    const db = new PGlite();
    const sql = monitorHashSql({ company: COMPANIES.one, hash: monitorTokenHash('synthetic-token') });
    try {
      await expect(db.exec(sql)).rejects.toThrow('fleet-plan-wrong-project');
      await db.exec(`
        CREATE SCHEMA fleet;
        CREATE TABLE fleet.identity(ref text PRIMARY KEY);
        INSERT INTO fleet.identity VALUES ('${COMPANIES.two.ref}');
      `);
      await expect(db.exec(sql)).rejects.toThrow('fleet-plan-wrong-project');
    } finally {
      await db.close();
    }
  });
});

describe('monitor schedule migration on PGlite', () => {
  let db;
  beforeAll(async () => {
    db = new PGlite();
    await db.exec(`
      CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
      CREATE SCHEMA auth; CREATE TABLE auth.users(id uuid PRIMARY KEY);
      CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS
        $$ SELECT nullif(current_setting('test.auth_uid', true), '')::uuid $$;
      GRANT USAGE ON SCHEMA public, auth TO anon, authenticated, service_role;
    `);
    for (const file of [
      '20261112000000_control_core.sql', '20261112000300_control_monitor_schedule.sql',
      '20261112000310_control_release_closed.sql', '20261112000320_control_monitor_fixes.sql',
      '20261112000330_control_monitor_fixes_2.sql',
    ]) {
      await db.exec(readFileSync(fileURLToPath(new URL(`../supabase/migrations/${file}`, import.meta.url)), 'utf8'));
    }
  }, 30_000);
  afterAll(async () => { await db.close(); });

  it('loads without extensions and schedules only secret-free dispatch calls', async () => {
    const extensions = await db.query(`SELECT to_regnamespace('cron') AS cron, to_regnamespace('net') AS net`);
    expect(extensions.rows).toEqual([{ cron: null, net: null }]);
    await expect(db.query('SELECT control_private.monitor_schedule_apply()')).resolves.toBeDefined();
    const sql = readFileSync(fileURLToPath(new URL('../supabase/migrations/20261112000320_control_monitor_fixes.sql', import.meta.url)), 'utf8');
    expect(sql).toContain("'0 5 * * 0'");
    expect(sql).toContain("cron.schedule('fleet-monitor', '*/15 * * * *', 'SELECT control_private.monitor_dispatch(''monitor'');')");
    expect(sql).not.toContain("v_command := format");
  });
});

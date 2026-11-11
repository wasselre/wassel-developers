// Offline monitor, delivery, token and schedule checks with synthetic companies and fake refs only.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { runMonitor } from '../supabase/functions/fleet-monitor/run.mjs';
import {
  createResendSender, deliver, formatAlert, weeklySummary,
} from '../supabase/functions/fleet-monitor/deliver.mjs';
import {
  makeMonitorToken, monitorTokenHash, provisionMonitorToken,
} from '../../scripts/fleet/lib/monitor.mjs';
import { main as monitorTokenCli } from '../../scripts/fleet/monitor-token.mjs';

const NOW = new Date('2026-11-12T12:00:00Z');
const COMPANIES = {
  one: {
    slug: 'synthetic-one', ref: 'fakeabcdefghijklmnop1', status: 'active',
    origin: 'https://synthetic-one.example.test',
  },
  two: {
    slug: 'synthetic-two', ref: 'fakeqrstuvwxyzabcdef2', status: 'active',
    origin: 'https://synthetic-two.example.test',
  },
};
const REGISTRY = { companies: COMPANIES };
const healthy = () => ({
  ok: true,
  blocked: 0,
  whatsapp: { byState: { WORKING: 1 }, downSince: [] },
  wallet: { balance: 50, daysLeft: 5 },
  disk: { usedPct: 50 },
  roles: { failed: 0 },
  backup: { lastOk: true, lastAt: '2026-11-12T01:00:00Z' },
});

function harness() {
  const state = {
    now: NOW,
    readings: { 'synthetic-one': healthy(), 'synthetic-two': healthy() },
    statuses: { 'synthetic-one': 'ACTIVE_HEALTHY', 'synthetic-two': 'ACTIVE_HEALTHY' },
    alerts: new Map(),
    raised: [], resolved: [], delivered: [], records: [],
  };
  const deps = {
    registry: REGISTRY,
    now: () => state.now,
    tokens: vi.fn(async (slug) => `synthetic-token-for-${slug}`),
    fetchMonitor: vi.fn(async (company) => state.readings[company.slug]),
    projectStatus: vi.fn(async (company) => state.statuses[company.slug]),
    record: vi.fn(async (slug, source, ok, reading) => { state.records.push({ slug, source, ok, reading }); }),
    raise: vi.fn(async (slug, rule, level, detail) => {
      state.raised.push({ slug, rule, level, detail });
      const key = `${slug ?? '*'}:${rule}`;
      const previous = state.alerts.get(key);
      const due = !previous || state.now.getTime() - previous.lastSentAt >= 4 * 60 * 60 * 1000;
      state.alerts.set(key, { lastSentAt: due ? state.now.getTime() : previous.lastSentAt });
      return due;
    }),
    resolve: vi.fn(async (slug, rule) => {
      state.resolved.push({ slug, rule });
      state.alerts.delete(`${slug ?? '*'}:${rule}`);
    }),
    deliver: vi.fn(async (alert) => { state.delivered.push(alert); }),
  };
  return { state, deps, run: () => runMonitor(deps) };
}

describe('fleet monitor run', () => {
  it('raises and delivers one today alert when one of two companies is down', async () => {
    const { state, run } = harness();
    state.readings['synthetic-one'].ok = false;
    const result = await run();

    expect(state.raised.filter((entry) => entry.rule === 'company_down')).toHaveLength(1);
    expect(state.delivered).toHaveLength(1);
    expect(state.delivered[0]).toMatchObject({ slug: 'synthetic-one', rule: 'company_down', level: 'today' });
    expect(state.records).toHaveLength(2);
    expect(result.readings).toHaveLength(2);
  });

  it('delivers nothing for the same open alert on a second run within four hours', async () => {
    const { state, run } = harness();
    state.readings['synthetic-one'].ok = false;
    await run();
    state.now = new Date('2026-11-12T15:59:59Z');
    await run();

    expect(state.raised.filter((entry) => entry.rule === 'company_down')).toHaveLength(2);
    expect(state.delivered).toHaveLength(1);
  });

  it('resolves a company alert after recovery', async () => {
    const { state, run } = harness();
    state.readings['synthetic-one'].ok = false;
    await run();
    state.readings['synthetic-one'] = healthy();
    await run();

    expect(state.resolved).toContainEqual({ slug: 'synthetic-one', rule: 'company_down' });
    expect(state.delivered).toHaveLength(1);
  });

  it('raises urgent all_down when every active company is down', async () => {
    const { state, run } = harness();
    for (const company of Object.values(COMPANIES)) {
      state.readings[company.slug].ok = false;
      state.statuses[company.slug] = 'ACTIVE_UNHEALTHY';
    }
    await run();

    expect(state.raised).toContainEqual(expect.objectContaining({ slug: null, rule: 'all_down', level: 'urgent' }));
    expect(state.delivered).toContainEqual(expect.objectContaining({ slug: null, rule: 'all_down', level: 'urgent' }));
  });

  it('keeps reading other companies when one monitor call fails', async () => {
    const { state, deps, run } = harness();
    deps.fetchMonitor.mockImplementation(async (company) => {
      if (company.slug === 'synthetic-one') throw new Error('synthetic network failure');
      return healthy();
    });
    const result = await run();

    expect(state.records.map((entry) => entry.slug)).toEqual(['synthetic-one', 'synthetic-two']);
    expect(state.delivered).toContainEqual(expect.objectContaining({ slug: 'synthetic-one', rule: 'company_down' }));
    expect(result.readings[1].reading.ok).toBe(true);
  });
});

describe('alert delivery', () => {
  const alert = {
    slug: 'synthetic-one', rule: 'company_down', level: 'today', detail: {}, at: NOW.toISOString(),
  };

  it('sends nothing when email is off', async () => {
    const sendEmail = vi.fn();
    const sendWhatsApp = vi.fn();
    const result = await deliver({ ...alert, level: 'urgent' }, {
      sendEmail, sendWhatsApp,
      settings: {
        alert_email_enabled: 'off', alert_email_from: 'fleet@example.test', alert_email_to: 'ops@example.test',
        alert_whatsapp_enabled: 'off',
      },
    });
    expect(sendEmail).not.toHaveBeenCalled();
    expect(sendWhatsApp).not.toHaveBeenCalled();
    expect(result.sent).toBe(false);
  });

  it('never uses WhatsApp for a today alert', async () => {
    const sendEmail = vi.fn();
    const sendWhatsApp = vi.fn();
    const result = await deliver(alert, {
      sendEmail, sendWhatsApp,
      settings: { alert_email_enabled: 'off', alert_whatsapp_enabled: 'on' },
    });
    expect(sendWhatsApp).not.toHaveBeenCalled();
    expect(result.whatsApp).toBe(false);
  });

  it('collects weekly alerts without sending them immediately', async () => {
    const sendEmail = vi.fn();
    const sendWhatsApp = vi.fn();
    const weeklyAlert = { ...alert, rule: 'disk_high', level: 'weekly' };
    const result = await deliver(weeklyAlert, {
      sendEmail, sendWhatsApp,
      settings: {
        alert_email_enabled: 'on', alert_email_from: 'fleet@example.test', alert_email_to: 'ops@example.test',
        alert_whatsapp_enabled: 'on',
      },
    });

    expect(sendEmail).not.toHaveBeenCalled();
    expect(sendWhatsApp).not.toHaveBeenCalled();
    expect(result.weekly).toContain('استخدام القرص مرتفع');
    const summary = weeklySummary([weeklyAlert]);
    expect(summary).toContain('Disk usage is high');
    expect(summary).toContain('synthetic-one');
    expect(summary).toContain('2026-11-12 15:00:00');
    expect(summary.indexOf('الملخص')).toBeLessThan(summary.indexOf('Weekly fleet monitor summary'));
  });

  it('formats urgent email and WhatsApp bilingually, Arabic first', async () => {
    const sendEmail = vi.fn();
    const sendWhatsApp = vi.fn();
    await deliver({ ...alert, level: 'urgent', rule: 'role_check_failed' }, {
      sendEmail, sendWhatsApp,
      settings: {
        alert_email_enabled: 'on', alert_email_from: 'fleet@example.test', alert_email_to: 'ops@example.test',
        alert_whatsapp_enabled: 'on',
      },
    });

    expect(sendEmail).toHaveBeenCalledOnce();
    expect(sendWhatsApp).toHaveBeenCalledOnce();
    const message = sendEmail.mock.calls[0][0];
    expect(message.subject.indexOf('تنبيه')).toBeLessThan(message.subject.indexOf('Fleet'));
    expect(message.text).toContain('احتمال تسريب بيانات');
    expect(message.text).toContain('A possible data leak');
    expect(message.text).toContain('Asia/Riyadh');
    expect(formatAlert(alert).text).toContain('Level: today');
  });

  it('uses the documented Resend request headers and response id through a fake fetch', async () => {
    const fetchImpl = vi.fn(async () => Response.json({
      id: '49a3999c-0ce1-4ea6-ab68-afcd6dc2e794',
    }));
    const send = createResendSender({ fetchImpl, apiKey: 're_xxxxxxxxx' });
    await expect(send({
      from: 'Acme <onboarding@resend.dev>',
      to: ['delivered@resend.dev'],
      subject: 'Your order is confirmed',
      text: 'Thanks for your order!',
    })).resolves.toEqual({ id: '49a3999c-0ce1-4ea6-ab68-afcd6dc2e794' });

    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe('https://api.resend.com/emails');
    expect(init.method).toBe('POST');
    expect(init.headers).toMatchObject({
      Authorization: 'Bearer re_xxxxxxxxx', 'Content-Type': 'application/json', 'User-Agent': 'wassel-fleet/1.0',
    });
    expect(JSON.parse(init.body)).toMatchObject({
      from: 'Acme <onboarding@resend.dev>', to: ['delivered@resend.dev'], subject: 'Your order is confirmed',
    });
  });
});

describe('monitor token tool', () => {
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
    expect(control.token).toBe(makeMonitorToken(random));
    expect(company.name).toBe('fleet_monitor_token_sha256');
    expect(company.hash).toBe(monitorTokenHash(control.token));
    expect(company).not.toHaveProperty('token');
    expect(lines.join('\n')).not.toContain(control.token);
    expect(lines.join('\n')).not.toContain(company.hash);
  });
});

describe('monitor schedule migration on PGlite', () => {
  let db;

  beforeAll(async () => {
    db = new PGlite();
    await db.exec(`
      CREATE ROLE anon;
      CREATE ROLE authenticated;
      CREATE ROLE service_role;
      CREATE SCHEMA auth;
      CREATE TABLE auth.users(id uuid PRIMARY KEY);
      CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS
        $$ SELECT nullif(current_setting('test.auth_uid', true), '')::uuid $$;
      GRANT USAGE ON SCHEMA public, auth TO anon, authenticated, service_role;
    `);
    await db.exec(readFileSync(fileURLToPath(new URL('../supabase/migrations/20261112000000_control_core.sql', import.meta.url)), 'utf8'));
    await db.exec(readFileSync(fileURLToPath(new URL('../supabase/migrations/20261112000300_control_monitor_schedule.sql', import.meta.url)), 'utf8'));
  }, 30_000);

  afterAll(async () => { await db.close(); });

  it('loads with the core file and creates no cron job without the setting', async () => {
    const extensions = await db.query(`SELECT to_regnamespace('cron') AS cron, to_regnamespace('net') AS net`);
    expect(extensions.rows).toEqual([{ cron: null, net: null }]);
    const table = await db.query(`SELECT c.relrowsecurity, (SELECT count(*)::int FROM public.control_settings) AS settings
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relname = 'control_settings'`);
    expect(table.rows).toEqual([{ relrowsecurity: true, settings: 0 }]);
    await expect(db.query('SELECT control_private.monitor_schedule_apply()')).resolves.toBeDefined();
  });
});

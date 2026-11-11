// Offline monitor, delivery, token and schedule checks with synthetic companies and fake refs only.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { runMonitor, runWeekly } from '../supabase/functions/fleet-monitor/run.mjs';
import {
  createResendSender, deliver, formatAlert, todayDeliveryOpen, weeklySummary,
} from '../supabase/functions/fleet-monitor/deliver.mjs';
import {
  makeMonitorToken, monitorTokenHash, provisionMonitorToken,
} from '../../scripts/fleet/lib/monitor.mjs';
import { main as monitorTokenCli } from '../../scripts/fleet/monitor-token.mjs';

const NOW = new Date('2026-11-12T12:00:00Z');
const COMPANIES = {
  one: {
    slug: 'synthetic-one', ref: 'fakeabcdefghijklmnop1', status: 'active',
    origin: 'https://synthetic-one.example.test', versionOrigin: 'https://version-one.example.test',
  },
  two: {
    slug: 'synthetic-two', ref: 'fakeqrstuvwxyzabcdef2', status: 'active',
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
    context: Object.fromEntries(Object.values(COMPANIES).map((company) => [company.slug, {
      releaseStopped: false, backupLastOk: true, backupLastAt: '2026-11-12T01:00:00Z',
    }])),
    alerts: new Map(), nextId: 1,
    raised: [], resolved: [], delivered: [], records: [], marked: [],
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
      state.alerts.set(key, { id, lastSentAt: previous?.lastSentAt ?? null });
      return { id, sendDue: due };
    }),
    resolve: vi.fn(async (slug, rule) => {
      state.resolved.push({ slug, rule });
      state.alerts.delete(`${slug ?? '*'}:${rule}`);
    }),
    deliver: vi.fn(async (alert) => { state.delivered.push(alert); return { sent: true, complete: true }; }),
    markSent: vi.fn(async (id) => {
      state.marked.push(id);
      for (const [key, alert] of state.alerts) if (alert.id === id) state.alerts.set(key, { ...alert, lastSentAt: state.now.getTime() });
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

  it('company_down requires both public endpoints to fail; a reachable non-5xx response is healthy', async () => {
    const { state, run } = harness();
    state.public['synthetic-one']['/api/version'] = { ok: false, status: 503 };
    state.public['synthetic-one']['/'] = { ok: true, status: 404 };
    await run();
    expect(state.raised.some((entry) => entry.rule === 'company_down')).toBe(false);

    state.public['synthetic-one']['/'] = { ok: false, status: 502 };
    await run();
    expect(state.raised).toContainEqual(expect.objectContaining({ slug: 'synthetic-one', rule: 'company_down' }));
  });

  it('raises urgent all_down from public checks even when monitors answer', async () => {
    const { state, run } = harness();
    for (const company of Object.values(COMPANIES)) {
      state.public[company.slug]['/api/version'] = { ok: false, status: 503 };
      state.public[company.slug]['/'] = { ok: false, status: 503 };
    }
    await run();
    expect(state.raised).toContainEqual(expect.objectContaining({ slug: null, rule: 'all_down', level: 'urgent' }));
    expect(state.delivered).toContainEqual(expect.objectContaining({ slug: null, rule: 'all_down', level: 'urgent' }));
  });

  it('uses release and nightly-backup context instead of monitor fields', async () => {
    const { state, run } = harness();
    state.context['synthetic-one'].releaseStopped = true;
    state.context['synthetic-one'].backupLastOk = false;
    state.readings['synthetic-one'].backup = { lastOk: true };
    await run();
    expect(state.raised).toContainEqual(expect.objectContaining({ slug: 'synthetic-one', rule: 'release_stopped' }));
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
    state.now = new Date('2026-11-12T12:15:00Z');
    await run();
    expect(sendEmail).toHaveBeenCalledTimes(2);
    expect(state.marked).toHaveLength(1);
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
    expect(result).toMatchObject({ sent: true, complete: false, email: true, whatsApp: false, error: 'WhatsApp sender not available' });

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

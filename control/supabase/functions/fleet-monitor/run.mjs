/**
 * Runs fleet health and weekly-summary passes with injected readers and writers. Public app checks
 * decide outages, monitor failures stay separate, and only confirmed delivery marks an alert sent.
 */
import { evaluate, fleetWide } from '../_shared/alerts.mjs';
import { weeklySummary } from './deliver.mjs';

const monitoredCompanies = (registry) => {
  const companies = Array.isArray(registry) ? registry : Object.values(registry?.companies ?? {});
  return companies.filter((company) => ['active', 'suspended'].includes(company?.status ?? 'active'));
};

const instant = (now) => {
  const value = typeof now === 'function' ? now() : now;
  return value instanceof Date ? value : new Date(value ?? Date.now());
};

export function publicHealth(path, origin, { status, body, location } = {}) {
  if (path === '/api/version') {
    return status === 200 && typeof body?.sha === 'string' && body.sha.trim().length > 0;
  }
  if (path !== '/') return false;
  if (status >= 200 && status < 300) return true;
  if (status < 300 || status >= 400 || !location) return false;
  try {
    return new URL(location, origin).origin === new URL(origin).origin;
  } catch {
    return false;
  }
}

export async function runMonitor({
  registry,
  fetchMonitor,
  fetchPublic,
  monitorContext = async () => ({}),
  tokens,
  record,
  raise,
  resolve,
  deliver,
  markSent = async () => {},
  recordFailure = async () => {},
  now = () => new Date(),
}) {
  const at = instant(now);
  const readings = [];
  const weekly = [];
  const errors = [];

  async function attempt(slug, stage, rule, operation) {
    try {
      return await operation();
    } catch {
      errors.push({ slug, stage, ...(rule ? { rule } : {}) });
      return undefined;
    }
  }

  async function publicEndpoint(company, path) {
    try {
      const result = await fetchPublic(company, path);
      if (typeof result === 'boolean') return { ok: result, status: null };
      return { ok: result?.ok === true, status: result?.status ?? null };
    } catch {
      return { ok: false, status: null };
    }
  }

  async function processRule(slug, rule, detail) {
    if (rule.ok) {
      await attempt(slug, 'resolve', rule.rule, () => resolve(slug, rule.rule));
      return;
    }
    const alert = {
      slug, rule: rule.rule, level: rule.level, detail, at: at.toISOString(),
    };
    if (rule.level === 'weekly') weekly.push(alert);
    const raised = await attempt(slug, 'raise', rule.rule, () => raise(slug, rule.rule, rule.level, detail));
    const alertId = raised && typeof raised === 'object' ? raised.id : null;
    if (raised !== true && raised?.sendDue !== true) return;

    const savedDetail = raised && typeof raised.detail === 'object' && !Array.isArray(raised.detail)
      ? { ...detail, ...raised.detail }
      : detail;
    const delivery = await attempt(slug, 'deliver', rule.rule, () => deliver({ ...alert, id: alertId, detail: savedDetail }));
    for (const error of delivery?.errors ?? []) errors.push({ slug, stage: 'deliver', rule: rule.rule, error });
    if (alertId === null || !delivery || delivery.held === true) return;
    const failedChannels = Array.isArray(delivery.failedChannels) ? delivery.failedChannels : [];
    if (delivery.sent === true) {
      await attempt(slug, 'mark_sent', rule.rule, () => markSent(alertId, failedChannels));
    } else if (failedChannels.length) {
      await attempt(slug, 'record_failure', rule.rule, () => recordFailure(alertId, failedChannels));
    }
  }

  const suppliedContext = await attempt(null, 'context', null, monitorContext) ?? {};
  const context = suppliedContext.companies ?? suppliedContext;

  for (const company of monitoredCompanies(registry)) {
    const slug = company.slug;
    let monitor;

    try {
      const token = await tokens(slug);
      if (!token) throw new Error('monitor token unavailable');
      const value = await fetchMonitor(company, token);
      if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('invalid monitor reading');
      monitor = value;
    } catch {
      monitor = { ok: false };
    }

    const [version, signIn] = await Promise.all([
      publicEndpoint(company, '/api/version'),
      publicEndpoint(company, '/'),
    ]);
    const publicDown = !version.ok && !signIn.ok;
    const monitorOk = monitor.ok === true;
    const companyContext = context?.[slug] ?? {};
    const backup = companyContext.backupLastOk !== undefined || companyContext.backupLastAt !== undefined
      ? { lastOk: companyContext.backupLastOk ?? null, lastAt: companyContext.backupLastAt ?? null }
      : monitor.backup;
    const reading = {
      ...monitor,
      ok: monitorOk && !publicDown,
      monitorOk,
      monitorError: monitorOk ? null : 'monitor_unavailable',
      public: { down: publicDown, version, signIn },
      ...(backup !== undefined ? { backup } : {}),
    };
    const active = (company.status ?? 'active') === 'active';
    readings.push({ slug, active, reading });

    await attempt(slug, 'record', null, () => record(slug, 'monitor', reading.ok, reading));
    for (const rule of evaluate(reading, { slug, now: at })) {
      await processRule(slug, rule, rule.detail);
    }
  }

  await processRule(null, fleetWide(readings.map(({ active, reading }) => ({ active, ...reading }))), {
    companies: readings.filter((entry) => entry.active).length,
  });
  await processRule(null, {
    rule: 'release_stopped', level: 'today', ok: suppliedContext.releaseStopped !== true,
  }, { source: 'latest_release_record' });

  return { at: at.toISOString(), readings, weekly, errors };
}

export async function runWeekly({ weeklyContext, deliver, now = () => new Date() }) {
  const at = instant(now);
  const report = typeof weeklyContext === 'function' ? await weeklyContext() : (weeklyContext ?? {});
  const summary = weeklySummary(report, { now: at });
  const delivery = await deliver({
    slug: null, rule: 'weekly_summary', level: 'weekly', at: at.toISOString(), report,
  });
  return {
    at: at.toISOString(),
    weekly: Array.isArray(report?.alerts) ? report.alerts : [],
    costs: Array.isArray(report?.costs) ? report.costs : [],
    unknownInventory: Array.isArray(report?.unknownInventory) ? report.unknownInventory : [],
    staleRestores: Array.isArray(report?.staleRestores) ? report.staleRestores : [],
    summary,
    delivery,
    errors: (delivery?.errors ?? []).map((error) => ({ slug: null, stage: 'deliver', rule: 'weekly_summary', error })),
  };
}

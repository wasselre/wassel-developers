/**
 * Runs one fleet health pass with injected readers and writers. Company failures are isolated,
 * readings contain no tokens, and alert_raise alone decides when a delivery is due.
 */
import { evaluate, fleetWide } from '../_shared/alerts.mjs';

const monitoredCompanies = (registry) => {
  const companies = Array.isArray(registry) ? registry : Object.values(registry?.companies ?? {});
  return companies.filter((company) => ['active', 'suspended'].includes(company?.status ?? 'active'));
};

const instant = (now) => {
  const value = typeof now === 'function' ? now() : now;
  return value instanceof Date ? value : new Date(value ?? Date.now());
};

export async function runMonitor({
  registry,
  fetchMonitor,
  projectStatus,
  tokens,
  record,
  raise,
  resolve,
  deliver,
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

  for (const company of monitoredCompanies(registry)) {
    const slug = company.slug;
    let monitor;
    let status;

    try {
      const token = await tokens(slug);
      if (!token) throw new Error('monitor token unavailable');
      const value = await fetchMonitor(company, token);
      if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('invalid monitor reading');
      monitor = value;
    } catch {
      monitor = { ok: false, error: 'monitor_unavailable' };
    }

    try {
      status = await projectStatus(company);
      if (typeof status !== 'string' || !status) throw new Error('invalid project status');
    } catch {
      status = 'UNKNOWN';
    }

    const reading = {
      ...monitor,
      ok: monitor.ok === true && status === 'ACTIVE_HEALTHY',
      status,
      ...(status === 'UNKNOWN' && !monitor.error ? { error: 'project_status_unavailable' } : {}),
    };
    const active = (company.status ?? 'active') === 'active';
    readings.push({ slug, active, reading });

    await attempt(slug, 'record', null, () => record(slug, 'monitor', reading.ok, reading));
    const rules = evaluate(reading, { slug, now: at, releaseStopped: company.releaseStopped === true });

    for (const rule of rules) {
      if (rule.ok) {
        await attempt(slug, 'resolve', rule.rule, () => resolve(slug, rule.rule));
        continue;
      }

      const alert = {
        slug,
        rule: rule.rule,
        level: rule.level,
        detail: rule.detail,
        at: at.toISOString(),
      };
      if (rule.level === 'weekly') weekly.push(alert);
      const due = await attempt(slug, 'raise', rule.rule, () => raise(slug, rule.rule, rule.level, rule.detail));
      if (due === true) {
        await attempt(slug, 'deliver', rule.rule, () => deliver(alert));
      }
    }
  }

  const fleetRule = fleetWide(readings.map(({ active, reading }) => ({ active, ...reading })));
  if (fleetRule.ok) {
    await attempt(null, 'resolve', fleetRule.rule, () => resolve(null, fleetRule.rule));
  } else {
    const detail = { companies: readings.filter((entry) => entry.active).length };
    const due = await attempt(null, 'raise', fleetRule.rule, () => raise(null, fleetRule.rule, fleetRule.level, detail));
    if (due === true) {
      await attempt(null, 'deliver', fleetRule.rule, () => deliver({
        slug: null,
        rule: fleetRule.rule,
        level: fleetRule.level,
        detail,
        at: at.toISOString(),
      }));
    }
  }

  return { at: at.toISOString(), readings, weekly, errors };
}

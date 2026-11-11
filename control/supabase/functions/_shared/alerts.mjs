/**
 * Evaluate fleet alert rules without I/O. A monitor reading has this shape; missing parts
 * mean "unknown" and never raise an alert by themselves:
 * { ok: boolean, error?: string, status?: string, version?: string,
 *   pendingMigrations?: number, blocked?: number,
 *   jobs?: [{ name, lastRunAt, lastOk }],
 *   whatsapp?: { byState: { WORKING: number, ... }, downSince: [iso] },
 *   ai?: { spentToday, capToday, trippedBreakers },
 *   wallet?: { balance, daysLeft }, disk?: { usedPct }, roles?: { failed },
 *   backup?: { lastOk, lastAt } }.
 *
 * evaluate(reading, { slug, now, releaseStopped }) returns every company rule as
 * { rule, level, ok, detail }, where ok=true means resolved. releaseStopped is supplied
 * separately by the release recorder because a monitor reading does not describe a release.
 * fleetWide(readings) accepts the active companies' readings; an entry with active=false is
 * ignored. It returns only { rule: 'all_down', level: 'urgent', ok }.
 */

const THIRTY_MINUTES_MS = 30 * 60 * 1000;

const companyDown = (reading) => reading?.ok === false
  || (typeof reading?.status === 'string' && reading.status !== 'ACTIVE_HEALTHY');

const numberAtLeast = (value, minimum) => typeof value === 'number'
  && Number.isFinite(value) && value >= minimum;

export function evaluate(reading, { slug, now, releaseStopped = false }) {
  const current = now instanceof Date ? now.getTime() : new Date(now).getTime();
  const downSince = Array.isArray(reading?.whatsapp?.downSince)
    ? reading.whatsapp.downSince.filter((value) => {
      const at = new Date(value).getTime();
      return Number.isFinite(current) && Number.isFinite(at) && current - at > THIRTY_MINUTES_MS;
    })
    : [];
  const down = companyDown(reading);

  return [
    {
      rule: 'company_down', level: 'today', ok: !down,
      detail: { slug, error: reading?.error ?? null, status: reading?.status ?? null },
    },
    {
      rule: 'line_down', level: 'today', ok: downSince.length === 0,
      detail: { slug, lines: downSince.length, downSince },
    },
    {
      rule: 'release_stopped', level: 'today', ok: releaseStopped !== true,
      detail: { slug, source: 'release_record' },
    },
    {
      rule: 'backup_failed', level: 'today', ok: reading?.backup?.lastOk !== false,
      detail: { slug, lastOk: reading?.backup?.lastOk ?? null, lastAt: reading?.backup?.lastAt ?? null },
    },
    {
      rule: 'wallet_empty', level: 'today',
      ok: !(typeof reading?.wallet?.daysLeft === 'number' && Number.isFinite(reading.wallet.daysLeft) && reading.wallet.daysLeft <= 0),
      detail: { slug, daysLeft: reading?.wallet?.daysLeft ?? null },
    },
    {
      rule: 'role_check_failed', level: 'urgent', ok: !numberAtLeast(reading?.roles?.failed, 1),
      detail: { slug, failed: reading?.roles?.failed ?? null, message: 'possible data leak' },
    },
    {
      rule: 'blocked_items', level: 'weekly', ok: !numberAtLeast(reading?.blocked, 1),
      detail: { slug, blocked: reading?.blocked ?? null },
    },
    {
      rule: 'disk_high', level: 'weekly', ok: !numberAtLeast(reading?.disk?.usedPct, 80),
      detail: { slug, usedPct: reading?.disk?.usedPct ?? null },
    },
  ];
}

export function fleetWide(readings) {
  const active = Array.isArray(readings) ? readings.filter((reading) => reading?.active !== false) : [];
  const allDown = active.length > 0 && active.every(companyDown);
  return { rule: 'all_down', level: 'urgent', ok: !allDown };
}

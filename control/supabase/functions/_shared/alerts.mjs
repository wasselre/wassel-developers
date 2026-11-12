/**
 * Evaluate fleet alert rules without I/O. Missing readings mean unknown and never raise by themselves.
 * Public HTTP checks alone decide company_down/all_down; monitor_unreachable is a separate rule.
 * Release and nightly-backup state comes from control_private.monitor_context().
 */

const THIRTY_MINUTES_MS = 30 * 60 * 1000;

const companyDown = (reading) => reading?.public?.down === true || reading?.publicOk === false;

const numberAtLeast = (value, minimum) => typeof value === 'number'
  && Number.isFinite(value) && value >= minimum;

export function evaluate(reading, { slug, now }) {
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
      rule: 'monitor_unreachable', level: 'today', ok: reading?.monitorOk !== false,
      detail: { slug, error: reading?.monitorError ?? null },
    },
    {
      rule: 'company_down', level: 'today', ok: !down,
      detail: {
        slug,
        version: reading?.public?.version ?? null,
        signIn: reading?.public?.signIn ?? null,
      },
    },
    {
      rule: 'line_down', level: 'today', ok: downSince.length === 0,
      detail: { slug, lines: downSince.length, downSince },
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
      rule: 'restore_waiting', level: 'today', ok: !numberAtLeast(reading?.restores?.open, 1),
      detail: {
        slug,
        open: reading?.restores?.open ?? null,
        oldestRequestedAt: reading?.restores?.oldestRequestedAt ?? null,
      },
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

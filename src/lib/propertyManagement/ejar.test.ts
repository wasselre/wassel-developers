import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { officeBlockers } from './ejar';
import { hasWords } from './labels';

const ready = { cr_number: '1010101010', unified_number: null, fal_number: '1200000000', fal_expires_on: '2028-01-01', fal_expired: false, ejar_registered: true, activation_status: 'not_requested' as const };

describe('office readiness for an Ejar activation request', () => {
  it('is ready when Ejar\'s checks are met', () => {
    expect(officeBlockers(ready)).toEqual([]);
  });

  it('lists what is missing in the order Ejar checks it', () => {
    const keys = officeBlockers({ ...ready, ejar_registered: false, fal_number: null, cr_number: null }).map(b => b.key);
    expect(keys).toEqual(['ejar_registered', 'fal', 'cr']);
  });

  it('blocks an expired FAL licence', () => {
    expect(officeBlockers({ ...ready, fal_expired: true }).map(b => b.key)).toEqual(['fal_expired']);
  });

  it('blocks a second request while one is pending or linked', () => {
    expect(officeBlockers({ ...ready, activation_status: 'pending' }).map(b => b.key)).toEqual(['pending']);
    expect(officeBlockers({ ...ready, activation_status: 'approved' }).map(b => b.key)).toEqual(['linked']);
  });

  it('lets a refused, rejected or expired office try again', () => {
    for (const s of ['refused', 'rejected', 'expired'] as const) expect(officeBlockers({ ...ready, activation_status: s })).toEqual([]);
  });
});

describe('migration 20261122100000', () => {
  const sql = readFileSync('supabase/migrations/20261122100000_pm_ejar_connector_fields.sql', 'utf8');

  it('words every refusal code it raises', () => {
    const codes = [...sql.matchAll(/RAISE EXCEPTION '([a-z_]+):/g)].map(m => m[1]!);
    const missing = [...new Set(codes)].filter(c => !hasWords(c));
    expect(missing).toEqual([]);
  });

  it('keeps the activation writer away from browsers', () => {
    expect(sql).toMatch(/REVOKE ALL ON FUNCTION public\.app_pm_ejar_office_activation\(jsonb\) FROM PUBLIC, anon, authenticated;/);
    expect(sql).toMatch(/GRANT EXECUTE ON FUNCTION public\.app_pm_ejar_office_activation\(jsonb\) TO service_role;/);
  });

  it('keeps Ejar\'s unit types in step with the connector', async () => {
    const { UNIT_TYPES } = await import('@/lib/ejar/types');
    for (const t of UNIT_TYPES) expect(sql).toContain(`'${t}'`);
  });
});

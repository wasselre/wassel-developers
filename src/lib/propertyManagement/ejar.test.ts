import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { officeBlockers, READINESS_AREAS, READINESS_WORDS } from './ejar';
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

describe('migration 20261122100100 (readiness)', () => {
  const sql = readFileSync('supabase/migrations/20261122100100_pm_ejar_readiness.sql', 'utf8');
  const items = [...sql.matchAll(/pm_ejar_item\((?:'([a-z]+)'|p_area), '([a-z_]+)', '(error|warning)'/g)];

  it('returns codes, areas and levels the screen can word', () => {
    expect(items.length).toBeGreaterThan(20);
    for (const [, area, code] of items) {
      expect(READINESS_WORDS[code!], code).toBeDefined();
      if (area) expect(Object.keys(READINESS_AREAS)).toContain(area);
    }
  });

  it('words every refusal code it raises', () => {
    const codes = [...sql.matchAll(/RAISE EXCEPTION '([a-z_]+):/g)].map(m => m[1]!);
    expect([...new Set(codes)].filter(c => !hasWords(c))).toEqual([]);
  });

  it('never returns identity numbers, dates of birth or IBANs', () => {
    const start = sql.search(/RETURN jsonb_build_object\(\s*'lease_id'/);
    expect(start).toBeGreaterThan(0);
    const returned = sql.slice(start, sql.indexOf('END $$;', start));
    expect(returned).not.toMatch(/id_number|birth_date'|iban_number/);
    expect(READINESS_WORDS.office_pending).toBeDefined(); // chosen by a CASE, so not matched above
  });

  it('is gated by pm.ejar.send and lease visibility', () => {
    expect(sql.match(/pm_require\('pm\.ejar\.send'\)/g)).toHaveLength(2);
    expect(sql).toMatch(/pm_lease_visible\(l\)/);
  });
});

describe('migration 20261122100000 review fixes', () => {
  const sql = readFileSync('supabase/migrations/20261122100000_pm_ejar_connector_fields.sql', 'utf8');
  it('never writes a non-number as NULL or rounds it, and never casts a payload boolean raw', () => {
    expect(sql).not.toMatch(/pm_num\(p->>'[a-z_]+'\)::integer/);
    expect(sql.match(/pm_ejar_whole\(p, '/g)).toHaveLength(4);
    expect(sql).not.toMatch(/->>'ejar_registered'\)::boolean/);
  });
});

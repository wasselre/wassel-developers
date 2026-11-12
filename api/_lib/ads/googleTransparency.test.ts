import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildGoogleTransparency } from './googleTransparency';

let db: PGlite;
beforeAll(async () => {
  db = new PGlite();
  await db.exec(`CREATE ROLE authenticated NOLOGIN; CREATE ROLE anon NOLOGIN; CREATE ROLE service_role NOLOGIN BYPASSRLS;
    CREATE SCHEMA app_private;
    CREATE FUNCTION app_private.has(workspace text, permission text) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT coalesce(nullif(current_setting('test.spend_view', true), ''), 'false')::boolean $$;`);
  await db.exec(readFileSync('supabase/migrations/20261112300500_ad_platform_objects.sql', 'utf8'));
  await db.exec(readFileSync('supabase/migrations/20261112300700_google_ads_transparency.sql', 'utf8'));
}, 120_000);
afterAll(async () => { await db?.close(); });

describe('Google transparency', () => {
  it('reports account/month real Google cost separately from the 30% fee', () => {
    const rows = buildGoogleTransparency([
      { customer_id: '1234567890', month: '2026-11', google_spend: '100.10', impressions: 1000, clicks: 30, currency: 'SAR' },
      { customer_id: '1234567890', month: '2026-11', google_spend: '0.01', impressions: 10, clicks: 1, currency: 'SAR' },
      { customer_id: '1234567890', month: '2026-10', google_spend: '250', impressions: 500, clicks: 20, currency: 'SAR' },
    ]);
    expect(rows).toEqual([
      { customerId: '1234567890', month: '2026-10', googleSpend: 250, wasselFee: 75, impressions: 500, clicks: 20, currency: 'SAR' },
      { customerId: '1234567890', month: '2026-11', googleSpend: 100.11, wasselFee: 30.03, impressions: 1010, clicks: 31, currency: 'SAR' },
    ]);
    expect(rows[1]!.googleSpend).not.toBe(rows[1]!.googleSpend + rows[1]!.wasselFee);
  });

  it('enforces ads.spend_view in the database and maps campaigns to customer ids', async () => {
    await db.query(`INSERT INTO public.app_ad_platform_objects
      (platform,kind,external_id,parent,campaign_ref,status,request_key,currency,lifetime_budget,ends_at)
      VALUES ('google_ads','campaign','42','1234567890','synthetic','PAUSED','google_ads:synthetic:search_atomic','SAR',100,'2026-12-01T21:00:00Z')`);
    await db.query(`INSERT INTO public.app_ad_insights_daily(platform,external_id,day,spend,impressions,clicks,currency)
      VALUES ('google_ads','42','2026-11-10',100.11,1010,31,'SAR')`);
    await db.exec(`SET ROLE authenticated; SELECT set_config('test.spend_view','false',false);`);
    try {
      await expect(db.query(`SELECT * FROM public.app_google_ads_insights('2026-11-01','2026-11-30')`)).rejects.toThrow(/Permission required/);
      await db.exec(`SELECT set_config('test.spend_view','true',false);`);
      const result = await db.query<Record<string, unknown>>(`SELECT * FROM public.app_google_ads_insights('2026-11-01','2026-11-30')`);
      expect(result.rows).toEqual([{ customer_id: '1234567890', month: '2026-11', google_spend: '100.110000', impressions: 1010, clicks: 31, currency: 'SAR' }]);
    } finally { await db.exec(`RESET ROLE; SELECT set_config('test.spend_view','false',false);`); }
  });
});

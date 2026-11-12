import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

let db: PGlite;

beforeAll(async () => {
  db = new PGlite();
  await db.exec(`
    CREATE ROLE authenticated NOLOGIN;
    CREATE ROLE anon NOLOGIN;
    CREATE ROLE service_role NOLOGIN BYPASSRLS;
    CREATE SCHEMA app_private;
    CREATE FUNCTION app_private.has(workspace text, permission text) RETURNS boolean
      LANGUAGE sql STABLE AS $$ SELECT coalesce(nullif(current_setting('test.campaigns_view', true), ''), 'false')::boolean $$;
  `);
  await db.exec(readFileSync('supabase/migrations/20261112300500_ad_platform_objects.sql', 'utf8'));
}, 120_000);

afterAll(async () => { await db?.close(); });

describe('non-Meta durable ad objects migration', () => {
  it('creates generic objects and daily insights with durable budget and creative checkpoints', async () => {
    const objects = await db.query<Record<string, unknown>>(`
      INSERT INTO public.app_ad_platform_objects
        (platform,kind,external_id,parent,campaign_ref,status,request_key,currency,lifetime_budget,creative_external_id)
      VALUES ('snapchat','ad','ad-synthetic','squad-synthetic','synthetic-campaign','ad_attempted','snapchat:synthetic:ad','SAR',100.25,'creative-synthetic')
      RETURNING platform,kind,external_id,parent,status,request_key,currency,lifetime_budget,creative_external_id
    `);
    expect(objects.rows[0]).toMatchObject({ platform: 'snapchat', kind: 'ad', external_id: 'ad-synthetic', status: 'ad_attempted', currency: 'SAR', lifetime_budget: '100.25', creative_external_id: 'creative-synthetic' });
    await expect(db.query(`INSERT INTO public.app_ad_platform_objects(platform,kind,campaign_ref,status,request_key)
      VALUES ('tiktok','campaign','other-campaign','creating','snapchat:synthetic:ad')`)).rejects.toThrow(/duplicate key/);
    const insights = await db.query<Record<string, unknown>>(`INSERT INTO public.app_ad_insights_daily
      (platform,external_id,day,spend,impressions,clicks,currency)
      VALUES ('snapchat','campaign-synthetic','2026-11-10',14.68,1079,42,'SAR') RETURNING *`);
    expect(insights.rows[0]).toMatchObject({ platform: 'snapchat', external_id: 'campaign-synthetic', day: new Date('2026-11-10T00:00:00Z'), spend: '14.68', impressions: 1079, clicks: 42, currency: 'SAR' });
    const policies = await db.query<{ policyname: string }>(`SELECT policyname FROM pg_policies
      WHERE schemaname='public' AND tablename IN ('app_ad_platform_objects','app_ad_insights_daily') ORDER BY tablename`);
    expect(policies.rows.map(row => row.policyname)).toEqual(['campaigns_view_ad_insights_daily', 'campaigns_view_ad_platform_objects']);
  });

  it('allows reads only with campaigns.view and leaves writes to the service role', async () => {
    try {
      await db.exec(`SET ROLE authenticated; SELECT set_config('test.campaigns_view','false',false);`);
      expect((await db.query('SELECT * FROM public.app_ad_platform_objects')).rows).toHaveLength(0);
      expect((await db.query('SELECT * FROM public.app_ad_insights_daily')).rows).toHaveLength(0);
      await expect(db.query(`INSERT INTO public.app_ad_platform_objects(platform,kind,campaign_ref,status,request_key)
        VALUES ('tiktok','campaign','browser-write','creating','tiktok:browser-write:campaign')`)).rejects.toThrow(/permission denied/);
      await db.exec(`SELECT set_config('test.campaigns_view','true',false);`);
      expect((await db.query('SELECT * FROM public.app_ad_platform_objects')).rows).toHaveLength(1);
      expect((await db.query('SELECT * FROM public.app_ad_insights_daily')).rows).toHaveLength(1);
    } finally {
      await db.exec(`RESET ROLE; SELECT set_config('test.campaigns_view','false',false);`);
    }
    await db.exec('SET ROLE service_role');
    try {
      await db.query(`UPDATE public.app_ad_platform_objects SET status='PAUSED' WHERE request_key='snapchat:synthetic:ad'`);
      await db.query(`INSERT INTO public.app_ad_insights_daily(platform,external_id,day,spend,impressions,clicks,currency)
        VALUES ('snapchat','campaign-synthetic','2026-11-10',15.00,1080,43,'SAR')
        ON CONFLICT (platform,external_id,day) DO UPDATE SET spend=excluded.spend,impressions=excluded.impressions,clicks=excluded.clicks`);
    } finally { await db.exec('RESET ROLE'); }
    expect((await db.query<{ spend: string }>(`SELECT spend FROM public.app_ad_insights_daily WHERE external_id='campaign-synthetic'`)).rows[0]?.spend).toBe('15.00');
  });
});

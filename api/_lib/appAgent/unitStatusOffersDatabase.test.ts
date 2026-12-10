/**
 * Migration 20261209370000_wa_agent_unit_status_offers (board step 4-6) on the assistant's test database:
 * the catalogue lists units that are not offered (status and shape only), and the turn context carries
 * only THIS customer's own active, approved price offers.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import type { PGlite } from '@electric-sql/pglite';
// @ts-expect-error A plain script helper, shared with no build.
import { bootAssistantDatabase, uuid } from '../../../scripts/lib/assistant-database.mjs';

let db: PGlite;
const q = async <T = Record<string, unknown>>(sql: string, args: unknown[] = []) => (await db.query<T>(sql, args)).rows;
const model = async (name: string) => (await q<{ id: string }>('select id from models where name=$1', [name]))[0].id;
const insert = async (name: string, id: string, data: Record<string, unknown>) => { await q('insert into records(id,model_id,data) values($1,$2,$3)', [id, await model(name), JSON.stringify(data)]); return id; };
const [project, hidden, me, other] = [uuid(1700), uuid(1701), uuid(1702), uuid(1703)];
const day = (n: number) => new Date(Date.now() + n * 86400_000).toISOString().slice(0, 10);

beforeAll(async () => {
  db = await bootAssistantDatabase('./');
  await db.exec(`
    CREATE TABLE IF NOT EXISTS public.app_project_payment_plans (project_id uuid PRIMARY KEY, plans jsonb NOT NULL DEFAULT '[]', updated_at timestamptz DEFAULT now(), updated_by uuid);
    CREATE TABLE IF NOT EXISTS public.app_project_buildings (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), project_id uuid NOT NULL, name text NOT NULL, phase text, floors integer, handover_date date, sort integer NOT NULL DEFAULT 0, created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now());
    CREATE TABLE IF NOT EXISTS public.app_project_messages (project_id uuid PRIMARY KEY, body_ar text, body_en text, file_ids uuid[] NOT NULL DEFAULT '{}', source text, updated_at timestamptz DEFAULT now(), updated_by uuid);`);
  for (const suffix of ['_wa_agent_project_extras.sql', '_wa_agent_memory.sql', '_wa_agent_location_view.sql', '_wa_agent_media_plans.sql', '_wa_agent_catalog_real_fields.sql', '_wa_agent_appointments.sql', '_wa_agent_unit_status_offers.sql']) {
    const name = readdirSync('./supabase/migrations/').find((n) => n.endsWith(suffix))!;
    await db.exec(readFileSync('./supabase/migrations/' + name, 'utf8'));
  }
  await db.exec(`SET app.inventory_action = 'on'`);
  await insert('all_projects', project, { project_name: 'Status Project' });
  await insert('all_projects', hidden, { project_name: 'Not approved' });
  await q('insert into app_wa_agent_projects(project_id,enabled) values($1,true),($2,false)', [project, hidden]);
  const unit = (n: number, data: Record<string, unknown>) => insert('units', uuid(n), { unit_type: 'شقة', bedrooms: 3, unit_area: 150, total_price: 900000, ...data });
  await unit(1710, { project_id: project, unit_code: 'U-100', unit_status: 'available' });
  await unit(1711, { project_id: project, unit_code: 'U-101', unit_status: 'reserved' });
  await unit(1712, { project_id: project, unit_code: 'U-102', unit_status: 'sold' });
  await unit(1713, { project_id: project, unit_code: 'U-103', unit_status: 'under_offer' });
  await unit(1714, { project_id: hidden, unit_code: 'U-900', unit_status: 'sold' });
  await unit(1715, { project_id: project, unit_code: 'U-104', unit_status: 'available' });
  // Offers: mine active and approved; mine awaiting approval; mine expired; another customer's.
  await insert('offer_prices', uuid(1720), { unit_id: uuid(1713), client_id: me, project_id: project, offer_status: 'sent', offer_amount: 850000, list_price_at_issue: 900000, discount_percent: 5.555, valid_until: day(10), offer_date: day(-1) });
  await insert('offer_prices', uuid(1721), { unit_id: uuid(1710), client_id: me, project_id: project, offer_status: 'pending_approval', offer_amount: 700000, valid_until: day(10) });
  await insert('offer_prices', uuid(1722), { unit_id: uuid(1715), client_id: me, project_id: project, offer_status: 'sent', offer_amount: 800000, valid_until: day(-2) });
  await insert('offer_prices', uuid(1723), { unit_id: uuid(1710), client_id: other, project_id: project, offer_status: 'sent', offer_amount: 600000, valid_until: day(10) });
}, 120_000);
afterAll(async () => { await db?.close(); });

describe('unit status and offers (board step 4-6)', () => {
  it('lists units that are not offered, with a plain status and no price or customer', async () => {
    const cat = (await q<{ c: { units: Array<{ code: string }>; unavailable_units: Array<Record<string, unknown>> } }>('select app_private.wa_agent_catalog() c'))[0].c;
    expect(cat.units.map((u) => u.code).sort()).toEqual(['U-100', 'U-104']);
    const byCode = Object.fromEntries(cat.unavailable_units.map((u) => [u.code, u]));
    expect(Object.keys(byCode).sort()).toEqual(['U-101', 'U-102', 'U-103']); // the unapproved project's U-900 stays out
    expect(byCode['U-101']).toEqual({ project_id: project, code: 'U-101', status: 'reserved', type: 'شقة', bedrooms: 3, area: 150 });
    expect(byCode['U-102']!.status).toBe('sold');
    expect(byCode['U-103']!.status).toBe('on_hold');
    expect(JSON.stringify(cat.unavailable_units)).not.toMatch(/price|client|900000/);
  });

  it('gives the customer only their own active approved offers', async () => {
    const mine = (await q<{ o: Array<Record<string, unknown>> }>('select app_private.wa_agent_client_offers($1) o', [me]))[0].o;
    expect(mine).toEqual([{ project_id: project, unit_id: uuid(1713), unit_code: 'U-103', amount: 850000, list_price: 900000, discount_percent: 5.56, valid_until: day(10), status: 'sent' }]);
    const none = (await q<{ o: unknown[] }>('select app_private.wa_agent_client_offers($1) o', [uuid(1799)]))[0].o;
    expect(none).toEqual([]);
  });

  it('puts the offers in the turn context and keeps the earlier patches', async () => {
    const ctx = (await q<{ d: string }>(`select pg_get_functiondef('app_private.wa_agent_context(uuid,uuid)'::regprocedure) d`))[0].d;
    expect(ctx).toContain("'offers',app_private.wa_agent_client_offers(c.client_id)");
    expect(ctx).toContain("'appointments',app_private.wa_agent_appointments(c.client_id)");
    const cat = (await q<{ d: string }>(`select pg_get_functiondef('app_private.wa_agent_catalog()'::regprocedure) d`))[0].d;
    expect(cat).toContain('wa_agent_record_city'); // the real-fields patch is still there
  });
});

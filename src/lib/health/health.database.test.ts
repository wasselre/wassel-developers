/**
 * The company health report on the real migrations, in a throwaway database: who may read it
 * (health.view, seeded to the Technical roles that see connection status or job logs), and that it
 * reports the record of migrations, switches, lines and what is blocked, with "not here" for a part
 * a company does not have.
 */
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { bootAssistantDatabase, PEOPLE } from '../../../scripts/lib/assistant-database.mjs';
import { LEDGER_SQL } from '../../../scripts/fleet/lib/apply.mjs';
import type { HealthReport } from './report';

let db: PGlite;
const q = async <T = Record<string, unknown>>(sql: string, args: unknown[] = []) => (await db.query<T>(sql, args)).rows;
const scalar = async <T = unknown>(sql: string, args: unknown[] = []): Promise<T> => Object.values((await q<Record<string, T>>(sql, args))[0] ?? { v: null })[0] as T;
const as = async <T>(user: string, run: () => Promise<T>): Promise<T> => {
  await db.exec(`SET ROLE authenticated; SELECT set_config('test.auth_uid','${user}',false);`);
  try { return await run(); } finally { await db.exec(`RESET ROLE; SELECT set_config('test.auth_uid','',false);`); }
};
const health = (user: string) => as(user, () => scalar<HealthReport>('select public.app_health()'));
const workspace = (kind: string) => scalar<string>('select id from app_workspaces where kind=$1', [kind]);
const role = (kind: string, key: string) => scalar<string>('select r.id from app_workspace_roles r join app_workspaces w on w.id=r.workspace_id where w.kind=$1 and r.key=$2', [kind, key]);
const access = async (kind: string, action: string, payload: Record<string, unknown>) =>
  as(PEOPLE.owner, async () => scalar('select public.app_access_save($1,$2,$3)', [await workspace(kind), action, JSON.stringify(payload)]));

beforeAll(async () => {
  db = await bootAssistantDatabase('./');
  await db.exec(`CREATE TABLE IF NOT EXISTS public.whatsapp_numbers(device_id text PRIMARY KEY, phone text NOT NULL, friendly_name_ar text, friendly_name_en text,
    is_default boolean NOT NULL DEFAULT false, is_active boolean NOT NULL DEFAULT true, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
    provider text NOT NULL DEFAULT 'haberchat', session_name text, is_operations boolean NOT NULL DEFAULT false);`);
  await db.exec(readFileSync('supabase/migrations/20261101120000_whatsapp_lines_from_settings.sql', 'utf8'));
  // The record the release tooling keeps (scripts/fleet/lib/apply.mjs), with a release that failed here.
  await db.exec(LEDGER_SQL);
  await db.exec(`INSERT INTO fleet.applied(file, sha256) VALUES ('20261005154631_foundation_01.sql', repeat('a', 64)), ('20261102600000_whatsapp_line_state.sql', repeat('b', 64));
    INSERT INTO fleet.releases(id, sha, result, files) VALUES ('20261103T080000Z-aaaaaaaaaaaa', repeat('a', 40), 'failed', '{}');`);
  await db.exec(`INSERT INTO app_whatsapp_connections(session_name,expected_phone,purpose,pairing_enabled,paired_phone,inbound_enabled)
    VALUES ('app_sales','+966500001234','sales',true,'+966500001234',true);
    SELECT public.app_whatsapp_line_observe('app_sales', 'FAILED', 'test', now() - interval '2 hours');`);
  await db.exec(readFileSync('supabase/migrations/20261103200000_company_health.sql', 'utf8'));
  await access('technical', 'member_save', { user_id: PEOPLE.other, role_ids: [await role('technical', 'viewer')] });
  await access('sales', 'member_save', { user_id: PEOPLE.agent, role_ids: [await role('sales', 'agent')] });
}, 120_000);
afterAll(async () => { await db?.close(); });

describe('who may read company health', () => {
  it('goes to the Technical roles that already see connection status or job logs, and to system owners', async () => {
    const holders = await q<{ key: string }>(`select r.key from app_workspace_role_permissions rp join app_workspace_roles r on r.id = rp.role_id
      join app_workspaces w on w.id = r.workspace_id where rp.permission_key = 'health.view' order by r.key`);
    expect(holders.map((h) => h.key)).toEqual(['admin', 'viewer']);
    expect((await health(PEOPLE.other)).migrations.recorded).toBe(2);
    expect((await health(PEOPLE.owner)).migrations.recorded).toBe(2);
  });

  it('is refused to anyone else, and to nobody signed in', async () => {
    await expect(health(PEOPLE.agent)).rejects.toThrow(/Permission required: company health/);
    await expect(health(PEOPLE.manager)).rejects.toThrow(/Permission required: company health/);
    await db.exec('SET ROLE anon');
    try { await expect(q('select public.app_health()')).rejects.toThrow(/permission denied/); } finally { await db.exec('RESET ROLE'); }
    await expect(as(PEOPLE.other, () => q('select app_private.health_report()'))).rejects.toThrow(/permission denied/);
  });

  it('follows the role: taking health.view away closes it', async () => {
    const viewer = await role('technical', 'viewer');
    await q(`delete from app_workspace_role_permissions where role_id = $1 and permission_key = 'health.view'`, [viewer]);
    try {
      await expect(health(PEOPLE.other)).rejects.toThrow(/Permission required/);
    } finally {
      await q(`insert into app_workspace_role_permissions(role_id, permission_key, scope) values ($1, 'health.view', 'all')`, [viewer]);
    }
  });
});

describe('what the report says', () => {
  it('the record of migrations and the last release, as the database keeps them', async () => {
    const report = await health(PEOPLE.other);
    expect(report.migrations.files.map((m) => m.file)).toEqual(['20261005154631_foundation_01.sql', '20261102600000_whatsapp_line_state.sql']);
    expect(report.last_release).toMatchObject({ id: '20261103T080000Z-aaaaaaaaaaaa', result: 'failed' });
  });

  it('each switch, with "not here" for a setting this company does not have', async () => {
    const report = await health(PEOPLE.other);
    const byKey = Object.fromEntries(report.switches.map((s) => [s.key, s]));
    expect(byKey.assistant).toMatchObject({ on: false, value: 'off' });
    expect(byKey.translation.on).toBeNull();
    expect(byKey.studio_writer.on).toBeNull();
    for (const s of report.switches) {
      expect(s.label_en.length).toBeGreaterThan(0);
      expect(s.label_ar.length).toBeGreaterThan(0);
    }
  });

  it('the lines with only the last four digits of a phone, and what is blocked', async () => {
    const report = await health(PEOPLE.other);
    expect(report.lines).toEqual([expect.objectContaining({ session_name: 'app_sales', phone_end: '1234', status: 'FAILED', inbound_enabled: true })]);
    expect(JSON.stringify(report)).not.toContain('500001234');
    expect(report.blocked.map((b) => [b.key, b.subject])).toEqual(expect.arrayContaining([['line_down', 'app_sales'], ['release', '20261103T080000Z-aaaaaaaaaaaa']]));
    expect(report.jobs).toBeNull();
  });
});

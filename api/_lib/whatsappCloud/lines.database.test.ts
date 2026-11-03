/**
 * Official lines on the real migrations, in a throwaway database: who may add one, that a
 * gateway line is never turned into one, and that only an opened line whose Meta number is
 * the registered phone becomes active, in the numbers list and the line health.
 */
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
// @ts-expect-error A plain script helper, shared with no build.
import { bootAssistantDatabase, PEOPLE } from '../../../scripts/lib/assistant-database.mjs';

let db: PGlite;
const q = async <T = Record<string, unknown>>(sql: string, args: unknown[] = []) => (await db.query<T>(sql, args)).rows;
const scalar = async <T = unknown>(sql: string, args: unknown[] = []): Promise<T> => Object.values((await q<Record<string, T>>(sql, args))[0] ?? { v: null })[0] as T;
const as = async <T>(user: string, run: () => Promise<T>): Promise<T> => {
  await db.exec(`SET ROLE authenticated; SELECT set_config('test.auth_uid','${user}',false);`);
  try { return await run(); } finally { await db.exec(`RESET ROLE; SELECT set_config('test.auth_uid','',false);`); }
};
const service = async <T>(run: () => Promise<T>): Promise<T> => { await db.exec('SET ROLE service_role'); try { return await run(); } finally { await db.exec('RESET ROLE'); } };

const NUMBER = '1417581324770534';
const ACCOUNT = '1444133197851144';
const PHONE = '+15551945085';
type Saved = { session_name: string; provider: string; pairing_enabled: boolean; inbound_enabled: boolean; paired_phone: string | null; version: number; cloud: { phone_number_id: string; verified_name: string | null } };
const save = (user: string, draft: Record<string, unknown>) => as(user, () => scalar<Saved>('select public.app_whatsapp_cloud_line_save($1::jsonb)', [JSON.stringify(draft)]));
const draft = (patch: Record<string, unknown> = {}) => ({ session_name: 'app_official', expected_phone: PHONE, purpose: 'sales', label_ar: 'الخط الرسمي', label_en: 'Official line', phone_number_id: NUMBER, waba_id: ACCOUNT, version: 0, ...patch });
const activate = (session: string, phone: string, number: string) => service(() => scalar<Saved>('select public.app_whatsapp_cloud_line_activate($1,$2,$3,$4::jsonb)', [session, phone, number, JSON.stringify({ verified_name: 'Wassel', quality_rating: 'GREEN' })]));
const open = async (session: string) => {
  const version = await scalar<number>('select version from app_whatsapp_connections where session_name=$1', [session]);
  return as(PEOPLE.other, () => scalar('select public.app_whatsapp_pairing_set($1,true,$2)', [session, version]));
};

beforeAll(async () => {
  db = await bootAssistantDatabase('./');
  // The foundation's numbers list, which the assistant's test database leaves out.
  await db.exec(`CREATE TABLE IF NOT EXISTS public.whatsapp_numbers(device_id text PRIMARY KEY, phone text NOT NULL, friendly_name_ar text, friendly_name_en text,
    is_default boolean NOT NULL DEFAULT false, is_active boolean NOT NULL DEFAULT true, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
    provider text NOT NULL DEFAULT 'haberchat', session_name text, is_operations boolean NOT NULL DEFAULT false,
    CONSTRAINT whatsapp_numbers_provider_check CHECK (provider = ANY (ARRAY['haberchat'::text, 'waha'::text])));`);
  await db.exec(readFileSync('supabase/migrations/20261101120000_whatsapp_lines_from_settings.sql', 'utf8'));
  await db.exec(readFileSync('supabase/migrations/20261103210000_whatsapp_official_lines.sql', 'utf8'));
  await db.exec(`INSERT INTO app_whatsapp_connections(session_name,expected_phone,purpose,pairing_enabled,paired_phone,inbound_enabled)
    VALUES ('app_sales','+966500000000','sales',true,'+966500000000',true);`);
  const role = (kind: string, key: string) => scalar<string>('select r.id from app_workspace_roles r join app_workspaces w on w.id=r.workspace_id where w.kind=$1 and r.key=$2', [kind, key]);
  const workspace = (kind: string) => scalar<string>('select id from app_workspaces where kind=$1', [kind]);
  await as(PEOPLE.owner, async () => {
    await scalar('select public.app_access_save($1,$2,$3)', [await workspace('technical'), 'member_save', JSON.stringify({ user_id: PEOPLE.other, role_ids: [await role('technical', 'admin')] })]);
    await scalar('select public.app_access_save($1,$2,$3)', [await workspace('sales'), 'member_save', JSON.stringify({ user_id: PEOPLE.agent, role_ids: [await role('sales', 'agent')] })]);
  });
}, 120_000);
afterAll(async () => { await db?.close(); });

describe('adding an official line', () => {
  it('needs the connections permission', async () => {
    await expect(save(PEOPLE.agent, draft())).rejects.toThrow(/permission/i);
  });

  it('adds it closed, as an official line with Meta\'s ids', async () => {
    const saved = await save(PEOPLE.other, draft());
    expect(saved).toMatchObject({ session_name: 'app_official', provider: 'meta_cloud', pairing_enabled: false, inbound_enabled: false, cloud: { phone_number_id: NUMBER } });
    expect(await scalar('select provider from app_whatsapp_connections where session_name=$1', ['app_sales'])).toBe('waha');
  });

  it('never turns a gateway line into an official one', async () => {
    await expect(save(PEOPLE.other, draft({ session_name: 'app_sales', phone_number_id: '1111111', version: 1 }))).rejects.toThrow(/gateway line/);
  });

  it('refuses a Meta number that is already another line, and bad ids', async () => {
    await expect(save(PEOPLE.other, draft({ session_name: 'app_twin' }))).rejects.toThrow(/already another line/);
    await expect(save(PEOPLE.other, draft({ session_name: 'app_bad', phone_number_id: '../me' }))).rejects.toThrow(/phone number id/);
    await expect(save(PEOPLE.other, draft({ session_name: 'app_bad', waba_id: 'x' }))).rejects.toThrow(/account id/);
  });

  it('is visible only to people who manage lines', async () => {
    expect(await as(PEOPLE.other, () => scalar<number>('select count(*)::int from app_whatsapp_cloud_lines'))).toBe(1);
    expect(await as(PEOPLE.agent, () => scalar<number>('select count(*)::int from app_whatsapp_cloud_lines'))).toBe(0);
  });
});

describe('activating an official line', () => {
  it('refuses a line that is not open', async () => {
    await expect(activate('app_official', PHONE, NUMBER)).rejects.toThrow(/not open/);
  });

  it('refuses when Meta answered for another number or phone', async () => {
    await open('app_official');
    await expect(activate('app_official', PHONE, '2222222')).rejects.toThrow(/different number/);
    await expect(activate('app_official', '+15550000000', NUMBER)).rejects.toThrow(/not the registered phone/);
  });

  it('activates the registered number into the numbers list and the line health', async () => {
    const line = await activate('app_official', PHONE, NUMBER);
    expect(line).toMatchObject({ inbound_enabled: true, paired_phone: PHONE, cloud: { verified_name: 'Wassel' } });
    expect((await q('select provider, is_active, phone from whatsapp_numbers where device_id=$1', ['app_official']))[0]).toEqual({ provider: 'meta_cloud', is_active: true, phone: PHONE });
    expect(await scalar('select status from app_whatsapp_line_state where session_name=$1', ['app_official'])).toBe('WORKING');
  });

  it('is not callable from the browser', async () => {
    await expect(as(PEOPLE.other, () => scalar('select public.app_whatsapp_cloud_line_activate($1,$2,$3)', ['app_official', PHONE, NUMBER]))).rejects.toThrow(/permission denied/);
  });

  it('cannot change an open line\'s identity until it is paused', async () => {
    const version = await scalar<number>('select version from app_whatsapp_connections where session_name=$1', ['app_official']);
    await expect(save(PEOPLE.other, draft({ version, label_en: 'Renamed' }))).rejects.toThrow(/Pause/);
    await as(PEOPLE.other, () => scalar('select public.app_whatsapp_pairing_set($1,false,$2)', ['app_official', version]));
    expect(await scalar('select is_active from whatsapp_numbers where device_id=$1', ['app_official'])).toBe(false);
    const renamed = await save(PEOPLE.other, draft({ version: version + 1, phone_number_id: '3333333' }));
    expect(renamed.cloud).toMatchObject({ phone_number_id: '3333333', verified_name: null });
  });
});

/**
 * Migration 20261222300000_whatsapp_meta_alerts on the real migrations, in a throwaway database: Meta's changes are
 * kept once each, and those that need attention become in-app notifications for the people who get line alerts.
 * Synthetic data only; nothing is sent.
 */
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
// @ts-expect-error A plain script helper, shared with no build.
import { bootAssistantDatabase, PEOPLE } from '../../../scripts/lib/assistant-database.mjs';
import { prepareSignupDatabase, SIGNUP_WABA } from './signupTestDatabase';

let db: PGlite;
const q = async <T = Record<string, unknown>>(sql: string, args: unknown[] = []) => (await db.query<T>(sql, args)).rows;
const scalar = async <T = unknown>(sql: string, args: unknown[] = []): Promise<T> => Object.values((await q<Record<string, T>>(sql, args))[0] ?? { v: null })[0] as T;
const service = async <T>(run: () => Promise<T>): Promise<T> => { await db.exec('SET ROLE service_role'); try { return await run(); } finally { await db.exec('RESET ROLE'); } };
const record = (field: string, value: Record<string, unknown>, waba = SIGNUP_WABA, at = '2026-12-15T09:00:00Z') => service(() => scalar<Record<string, unknown>>(
  'select public.app_whatsapp_meta_event_record($1,$2,$3,$4)', [waba, field, JSON.stringify(value), at]));
const told = (person: string) => q<{ kind: string; title_ar: string; title_en: string; body_ar: string; url: string }>(
  "select kind, title_ar, title_en, body_ar, url from notifications where user_id=$1 and kind='whatsapp_meta_alert' order by created_at, id", [person]);

beforeAll(async () => {
  db = await bootAssistantDatabase('./');
  await prepareSignupDatabase(db);
  await db.exec(readFileSync('supabase/migrations/20261222300000_whatsapp_meta_alerts.sql', 'utf8'));
  await db.exec(readFileSync('supabase/migrations/20261223600000_whatsapp_meta_alerts_in_app.sql', 'utf8'));
  // The manager is the one chosen to get line alerts.
  await q('update app_whatsapp_line_alert_settings set recipient_user_ids = $1', [[PEOPLE.manager]]);
}, 180_000);
afterAll(async () => { await db?.close(); });
beforeEach(async () => { await db.exec("DELETE FROM app_whatsapp_meta_events; DELETE FROM notifications WHERE kind = 'whatsapp_meta_alert';"); });

describe('Meta alerts (migration 20261222300000)', () => {
  it('shows in the header\'s WhatsApp list beside a line down, for its own person only, until marked read (20261223600000)', async () => {
    await record('message_template_status_update', { event: 'REJECTED', message_template_id: 900009, message_template_name: 'offer', message_template_language: 'ar' });
    await q(`insert into notifications(user_id, kind, title_ar, title_en, url) values ($1, 'whatsapp_line_down', 'خط المبيعات متوقف', 'Sales line is down', '/whatsapp-workspace/lines')`, [PEOPLE.manager]);
    const as = async <T>(person: string, run: () => Promise<T>): Promise<T> => {
      await db.exec(`SET ROLE authenticated; SELECT set_config('test.auth_uid','${person}',false);`);
      try { return await run(); } finally { await db.exec(`RESET ROLE; SELECT set_config('test.auth_uid','',false);`); }
    };
    type Row = { id: string; kind: string; title_ar: string; url: string };
    const list = (person: string) => as(person, () => scalar<Row[]>('select public.app_whatsapp_line_notices()'));
    const mine = await list(PEOPLE.manager);
    expect(mine.map((n) => n.kind).sort()).toEqual(['whatsapp_line_down', 'whatsapp_meta_alert']);
    const meta = mine.find((n) => n.kind === 'whatsapp_meta_alert')!;
    expect(meta).toMatchObject({ title_ar: 'القالب «offer» (ar) رفضته ميتا', url: '/whatsapp-workspace/templates' });
    expect(await list(PEOPLE.agent)).toEqual([]);
    // Someone else cannot close it; its person can.
    await as(PEOPLE.agent, () => q('select public.app_whatsapp_line_notice_read($1)', [meta.id]));
    expect(await list(PEOPLE.manager)).toHaveLength(2);
    await as(PEOPLE.manager, () => q('select public.app_whatsapp_line_notice_read($1)', [meta.id]));
    expect((await list(PEOPLE.manager)).map((n) => n.kind)).toEqual(['whatsapp_line_down']);
    await q("delete from notifications where kind = 'whatsapp_line_down'");
  });

  it('tells whoever gets line alerts when Meta pauses a template, once however often Meta sends it', async () => {
    const paused = { event: 'PAUSED', message_template_id: 900001, message_template_name: 'launch', message_template_language: 'ar', reason: 'NONE' };
    expect(await record('message_template_status_update', paused)).toMatchObject({ recorded: true, alert: true, told: 1, event: 'PAUSED' });
    expect(await record('message_template_status_update', paused)).toMatchObject({ recorded: false, reason: 'repeat' });
    const [notice] = await told(PEOPLE.manager);
    expect(notice).toMatchObject({ title_ar: 'القالب «launch» (ar) أوقفته ميتا مؤقتًا', url: '/whatsapp-workspace/templates' });
    expect(notice!.body_ar).toContain('تنتظر حتى ترفع ميتا الإيقاف');
    expect(await told(PEOPLE.agent)).toEqual([]);
    // The same change on a later day is a new one.
    expect(await record('message_template_status_update', paused, SIGNUP_WABA, '2026-12-22T09:00:00Z')).toMatchObject({ recorded: true, told: 1 });
  });

  it('words number quality, limits and name reviews, and keeps changes that need nobody without telling', async () => {
    await record('phone_number_quality_update', { display_phone_number: '15551945085', event: 'FLAGGED', current_limit: 'TIER_1K' });
    await record('phone_number_name_update', { display_phone_number: '15551945085', decision: 'REJECTED', requested_verified_name: 'Wassel' });
    expect((await told(PEOPLE.manager)).map((n) => n.title_ar).sort()).toEqual(['الرقم +15551945085: جودته منخفضة', 'الرقم +15551945085: رُفض اسم العرض'].sort());
    expect(await record('message_template_status_update', { event: 'PENDING', message_template_name: 'x' })).toMatchObject({ recorded: true, alert: false, told: 0 });
    expect(await record('business_capability_update', { max_daily_conversation_per_phone: 1000 })).toMatchObject({ recorded: true, alert: false });
    expect(await told(PEOPLE.manager)).toHaveLength(2);
  });

  it('keeps nothing for an account the company does not hold, and refuses everyone but the service', async () => {
    expect(await record('account_update', { event: 'ACCOUNT_VIOLATION' }, '99999999999')).toEqual({ recorded: false, reason: 'unknown_account' });
    expect(await scalar<number>('select count(*)::int from app_whatsapp_meta_events')).toBe(0);
    await db.exec(`SET ROLE authenticated; SELECT set_config('test.auth_uid','${PEOPLE.owner}',false);`);
    try {
      await expect(q('select public.app_whatsapp_meta_event_record($1,$2,$3)', [SIGNUP_WABA, 'account_update', '{"event":"ACCOUNT_VIOLATION"}'])).rejects.toThrow(/permission denied/);
      await expect(q('select * from app_whatsapp_meta_events')).rejects.toThrow(/permission denied/);
    } finally { await db.exec(`RESET ROLE; SELECT set_config('test.auth_uid','',false);`); }
  });
});

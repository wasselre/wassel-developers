/**
 * Migration 20261223200000_whatsapp_meta_alerts_from_reads on the real migrations, in a throwaway database: the
 * template and number reads every company makes raise the same Meta alerts as the webhook, and a change seen by both
 * sources is told once. Synthetic data only; nothing is sent.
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
const record = (field: string, value: Record<string, unknown>, at = '2026-12-15T09:00:00Z') => service(() => scalar<Record<string, unknown>>(
  'select public.app_whatsapp_meta_event_record($1,$2,$3,$4)', [SIGNUP_WABA, field, JSON.stringify(value), at]));
const told = async () => (await q<{ title_ar: string }>(
  "select title_ar from notifications where user_id=$1 and kind='whatsapp_meta_alert' order by created_at, id", [PEOPLE.manager])).map((n) => n.title_ar);
// A read stores what Meta said, as syncTemplates and the health read do (as the owner here: the triggers fire for any writer).
const readTemplate = (fields: Record<string, string>) => (q(
  `update app_whatsapp_templates set ${Object.keys(fields).map((k, i) => `${k} = $${i + 1}`).join(', ')}, synced_at = now() where template_id = '900001'`, Object.values(fields)));
const readNumber = (fields: Record<string, string>) => (q(
  `update app_whatsapp_cloud_lines set ${Object.keys(fields).map((k, i) => `${k} = $${i + 1}`).join(', ')}, checked_at = now() where session_name = 'app_cloud_a'`, Object.values(fields)));

beforeAll(async () => {
  db = await bootAssistantDatabase('./');
  await prepareSignupDatabase(db);
  await db.exec(readFileSync('supabase/migrations/20261222300000_whatsapp_meta_alerts.sql', 'utf8'));
  // The timer's due check (20261218500000, 20261218700000) is outside this chain: its pieces stand in.
  await db.exec(`ALTER TABLE app_whatsapp_flow_runs ADD COLUMN IF NOT EXISTS held_input jsonb;
    CREATE OR REPLACE FUNCTION app_private.whatsapp_line_held(p text) RETURNS boolean LANGUAGE sql AS $f$ SELECT false $f$;
    CREATE OR REPLACE FUNCTION public.app_whatsapp_cloud_health_due() RETURNS SETOF text LANGUAGE sql AS $f$ SELECT NULL::text WHERE false $f$;
    CREATE OR REPLACE FUNCTION app_private.module_on(p text) RETURNS boolean LANGUAGE sql AS $f$ SELECT true $f$;`);
  await db.exec(readFileSync('supabase/migrations/20261223200000_whatsapp_meta_alerts_from_reads.sql', 'utf8'));
  await q('update app_whatsapp_line_alert_settings set recipient_user_ids = $1', [[PEOPLE.manager]]);
  await q(`update app_whatsapp_connections set paired_phone = expected_phone, pairing_enabled = true where session_name = 'app_cloud_a'`);
  await q(`insert into app_whatsapp_templates(template_id, waba_id, name, language, category, status, quality_score, synced_at)
    values ('900001', $1, 'launch', 'ar', 'MARKETING', 'APPROVED', 'GREEN', now())`, [SIGNUP_WABA]);
  await q(`update app_whatsapp_cloud_lines set quality_rating = 'GREEN', messaging_limit = 'TIER_1K', name_status = 'APPROVED', checked_at = now()
    where session_name = 'app_cloud_a'`);
}, 180_000);
afterAll(async () => { await db?.close(); });
beforeEach(async () => {
  await db.exec("DELETE FROM app_whatsapp_meta_events; DELETE FROM notifications WHERE kind = 'whatsapp_meta_alert';");
});

describe('Meta alerts from each company\'s own reads (migration 20261223200000)', () => {
  it('a template read that finds it paused tells the line-alert people, once; back to approved says so', async () => {
    await readTemplate({ status: 'PAUSED' });
    await readTemplate({ status: 'PAUSED' });
    expect(await told()).toEqual(['القالب «launch» (ar) أوقفته ميتا مؤقتًا']);
    await readTemplate({ status: 'APPROVED' });
    expect((await told())[1]).toBe('القالب «launch» (ar) عاد صالحًا للاستخدام');
    // The app's own "sent for review" is not Meta's answer, but Meta's answer to it is told once.
    await readTemplate({ status: 'PENDING' });
    expect(await told()).toHaveLength(2);
    await readTemplate({ status: 'APPROVED' });
    await readTemplate({ status: 'APPROVED' });
    expect((await told()).slice(2)).toEqual(['القالب «launch» (ar) اعتمدته ميتا']);
  });

  it('Meta\'s answer to a resubmitted template is told once, from either source; a type chosen while editing is not an alert', async () => {
    await readTemplate({ status: 'REJECTED' });
    // The person fixes it, changes its type and sends it again: nothing to tell.
    await readTemplate({ status: 'PENDING', category: 'UTILITY' });
    expect(await told()).toEqual(['القالب «launch» (ar) رفضته ميتا']);
    await readTemplate({ status: 'REJECTED' });
    expect(await told()).toEqual(['القالب «launch» (ar) رفضته ميتا', 'القالب «launch» (ar) رفضته ميتا']);
    // Again, with the webhook first this time: told by the webhook, the read after it says nothing.
    await readTemplate({ status: 'PENDING' });
    expect(await record('message_template_status_update',
      { event: 'APPROVED', message_template_id: '900001', message_template_name: 'launch', message_template_language: 'ar' }))
      .toMatchObject({ recorded: true, alert: true });
    await readTemplate({ status: 'APPROVED' });
    expect(await told()).toHaveLength(3);
    // An edit empties the row's quality: "back" is still told against the low that was known.
    await readTemplate({ quality_score: 'RED' });
    await q("update app_whatsapp_templates set quality_score = null where template_id = '900001'");
    await readTemplate({ quality_score: 'GREEN' });
    expect((await told()).slice(3)).toEqual(['القالب «launch» (ar): جودة منخفضة', 'القالب «launch» (ar): عادت جودته عالية']);
    await readTemplate({ category: 'MARKETING' });
  });

  it('the webhook first, then the read of the same change: told once; and the other way round', async () => {
    const paused = { event: 'PAUSED', message_template_id: '900001', message_template_name: 'launch', message_template_language: 'ar' };
    expect(await record('message_template_status_update', paused)).toMatchObject({ recorded: true, alert: true, told: 1 });
    await readTemplate({ status: 'PAUSED' });
    expect(await told()).toHaveLength(1);
    // The read first (quality low), then Meta's webhook for the same drop.
    await readTemplate({ quality_score: 'RED' });
    expect(await record('message_template_quality_update',
      { message_template_id: '900001', message_template_name: 'launch', message_template_language: 'ar', new_quality_score: 'RED', previous_quality_score: 'GREEN' }))
      .toMatchObject({ recorded: true, alert: false, already_told: true });
    expect((await told()).sort()).toEqual(['القالب «launch» (ar) أوقفته ميتا مؤقتًا', 'القالب «launch» (ar): جودة منخفضة'].sort());
    await readTemplate({ status: 'APPROVED', quality_score: 'GREEN' });
  });

  it('a number read: low quality, a lowered limit and a rejected name each tell once, matched to the webhook by phone', async () => {
    await readNumber({ quality_rating: 'RED' });
    expect(await record('phone_number_quality_update', { display_phone_number: '15551945085', event: 'FLAGGED' })).toMatchObject({ alert: false });
    await readNumber({ messaging_limit: 'TIER_250' });
    await readNumber({ name_status: 'DECLINED' });
    expect(await record('phone_number_name_update', { display_phone_number: '15551945085', decision: 'REJECTED' })).toMatchObject({ alert: false });
    // Notices made in the same instant have no order between them.
    expect((await told()).sort()).toEqual(['الرقم +15551945085: جودته منخفضة', 'الرقم +15551945085: خُفّض حدّه اليومي', 'الرقم +15551945085: رُفض اسم العرض'].sort());
    // Medium quality moves the known value without an alert; back to high says so.
    await readNumber({ quality_rating: 'YELLOW' });
    await readNumber({ quality_rating: 'GREEN' });
    expect((await told()).filter((t) => t.endsWith('عادت جودته'))).toEqual(['الرقم +15551945085: عادت جودته']);
    expect(await told()).toHaveLength(4);
    // High, medium, high: never told low, so never told "back".
    await readNumber({ quality_rating: 'YELLOW' });
    await readNumber({ quality_rating: 'GREEN' });
    expect(await told()).toHaveLength(4);
  });

  it('a first read of a value tells nobody, and an alert never stops a read from being stored', async () => {
    await q("insert into app_whatsapp_templates(template_id, waba_id, name, language, category, status, synced_at) values ('900002', $1, 'news', 'ar', 'MARKETING', 'APPROVED', now())", [SIGNUP_WABA]);
    await q("update app_whatsapp_templates set quality_score = 'RED' where template_id = '900002'");
    expect(await told()).toEqual([]);
    // With the notification path broken, the read is still stored.
    await db.exec('ALTER FUNCTION app_private.lz_notify RENAME TO lz_notify_away');
    try {
      await readTemplate({ status: 'DISABLED' });
      expect(await scalar<string>("select status from app_whatsapp_templates where template_id='900001'")).toBe('DISABLED');
    } finally { await db.exec('ALTER FUNCTION app_private.lz_notify_away RENAME TO lz_notify'); }
  });

  it('templates are read per account: in use every 15 minutes, before a send, six hours otherwise; a failure waits an hour', async () => {
    const due = async () => (await service(() => q<Record<string, string>>('select * from public.app_whatsapp_templates_due_accounts()'))).map((r) => Object.values(r)[0]);
    await q("update app_whatsapp_templates set synced_at = now() - interval '20 minutes'");
    expect(await due()).toEqual([]);
    // A scheduled broadcast tomorrow uses it: read every 15 minutes.
    await q(`insert into app_whatsapp_broadcasts(name, session_name, template_name, template_language, status, scheduled_at)
      values ('Launch', 'app_cloud_a', 'launch', 'ar', 'scheduled', now() + interval '1 day')`);
    expect(await due()).toEqual([SIGNUP_WABA]);
    await q("update app_whatsapp_templates set synced_at = now() - interval '7 minutes'");
    expect(await due()).toEqual([]);
    // About to send: read again right before.
    await q("update app_whatsapp_broadcasts set scheduled_at = now() + interval '2 minutes'");
    expect(await due()).toEqual([SIGNUP_WABA]);
    await q('delete from app_whatsapp_broadcasts');
    // An active flow with a step using it, on every line (no line named) or on its own line: every 15 minutes too.
    // A draft or paused flow, or a flow on another line, does not count.
    await q("update app_whatsapp_templates set synced_at = now() - interval '20 minutes'");
    const graph = JSON.stringify({ version: 1, start: 'n1', nodes: [{ id: 'n1', type: 'template', name: 'launch', language: 'ar' }] });
    const flow = await scalar<string>(`insert into app_whatsapp_flows(name_ar, name_en, status, published_graph, sessions)
      values ('ترحيب', 'Welcome', 'draft', $1::jsonb, '{}') returning id`, [graph]);
    expect(await due()).toEqual([]);
    await q("update app_whatsapp_flows set status = 'active' where id = $1", [flow]);
    expect(await due()).toEqual([SIGNUP_WABA]);
    await q("update app_whatsapp_flows set sessions = '{app_cloud_other}' where id = $1", [flow]);
    expect(await due()).toEqual([]);
    await q("update app_whatsapp_flows set sessions = '{app_cloud_a}' where id = $1", [flow]);
    expect(await due()).toEqual([SIGNUP_WABA]);
    await q("update app_whatsapp_flows set status = 'paused' where id = $1", [flow]);
    expect(await due()).toEqual([]);
    await q('delete from app_whatsapp_flows where id = $1', [flow]);
    // Six hours old: due; a failed read holds the account an hour, a good one clears it.
    await q("update app_whatsapp_templates set synced_at = now() - interval '7 hours'");
    expect(await due()).toEqual([SIGNUP_WABA]);
    expect(await service(() => scalar<boolean>('select public.app_whatsapp_cloud_due()'))).toBe(true);
    await service(() => q('select public.app_whatsapp_templates_read($1, false)', [SIGNUP_WABA]));
    expect(await due()).toEqual([]);
    await service(() => q('select public.app_whatsapp_templates_read($1, true)', [SIGNUP_WABA]));
    expect(await due()).toEqual([SIGNUP_WABA]);
    await q("update app_whatsapp_templates set synced_at = now()");
    await db.exec(`SET ROLE authenticated; SELECT set_config('test.auth_uid','${PEOPLE.owner}',false);`);
    try {
      await expect(q('select * from app_whatsapp_meta_state')).rejects.toThrow(/permission denied/);
      await expect(q('select * from public.app_whatsapp_templates_due_accounts()')).rejects.toThrow(/permission denied/);
      await expect(q("select public.app_whatsapp_templates_read('x', true)")).rejects.toThrow(/permission denied/);
    } finally { await db.exec(`RESET ROLE; SELECT set_config('test.auth_uid','',false);`); }
  });
});

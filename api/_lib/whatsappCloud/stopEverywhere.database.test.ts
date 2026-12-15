/**
 * A customer's stop ends every automatic message (migration 20261214100100, whatsappStop.ts, the gateway's webhook,
 * the official line and the flow runner), on the real migrations in a throwaway database. The gateway and Meta are
 * recorded, nothing is sent. Synthetic data only.
 */
import { createHmac } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';

const f = vi.hoisted(() => ({
  db: null as unknown, client: null as unknown, broken: new Set<string>(),
  gateway: vi.fn(), meta: vi.fn(), bump: vi.fn(), beforeMeta: null as null | (() => Promise<void>),
  official: { session: 'app_cloud_a', active: true, phoneNumberId: '1', purpose: 'sales' },
}));
vi.mock('../supabaseServer.js', () => ({ getServiceSupabase: () => f.client }));
vi.mock('../activityLogger.js', () => ({ logWebhookReceipt: vi.fn(), logServerActivity: vi.fn() }));
vi.mock('../whatsappLine.js', () => ({ observeLine: vi.fn(async () => true) }));
vi.mock('../leadPortals.js', () => ({ wakeWorker: vi.fn() }));
vi.mock('../transcription/voiceNotes.js', () => ({ queueGatewayVoiceNote: vi.fn(async () => 'queued') }));
vi.mock('../whatsappConnection.js', async (original) => ({ ...await original<object>(), assertInboundEnabled: () => {}, requireRegisteredSession: vi.fn(async () => ({ expected_phone: null })) }));
vi.mock('../whatsappGateway.js', async () => {
  const waha = await vi.importActual<typeof import('../waha')>('../waha');
  return {
    resolveWahaCounterpartyPhone: waha.resolveWahaCounterpartyPhone, recoverWahaText: waha.recoverWahaText, extractAdReferral: () => null,
    resolveLidToPhone: async () => null, mirrorWahaHostedMedia: async () => null, getGroupSubject: async () => null, sendAnswerOnLine: f.gateway,
  };
});
vi.mock('../chatIngest.js', async (original) => ({
  ...await original<object>(), bumpConversationRecord: f.bump, attachAdResolution: vi.fn(),
  upsertChatMessage: async (row: Record<string, unknown>) => {
    const keep = ['id', 'chat_wid', 'conversation_record_id', 'device_id', 'flow', 'kind', 'body', 'date'];
    const { rows } = await (f.db as PGlite).query(`insert into chat_messages(${keep.join(',')}) values (${keep.map((_, i) => `$${i + 1}`).join(',')}) on conflict (id) do nothing returning id`, keep.map((k) => row[k]));
    return { isNew: rows.length === 1 };
  },
}));
vi.mock('./lines.js', () => {
  const line = async (session: string) => (session === 'app_cloud_a' ? f.official : null);
  return { cloudLineForSend: line, cloudLineBySession: line, cloudLineByNumber: async () => f.official };
});
vi.mock('./send.js', () => ({ sendOnCloudLine: f.meta, sendCloudButtons: f.meta, sendCloudList: f.meta, sendCloudMessage: f.meta, sendCloudTemplate: f.meta }));

// @ts-expect-error A plain script helper, shared with no build.
import { PEOPLE } from '../../../scripts/lib/assistant-database.mjs';
import { bootBeforeStop, STOP_MIGRATION, supabaseOver } from './stopTestDatabase';
import { confirmStop } from '../whatsappStop';
import { isStopConfirmation, STOP_CONFIRMATION_TEXT as STOP_CONFIRMATION } from '../../../src/lib/whatsappAgent/builtInWords';
import { uuidV5FromWidSync } from '../chatIngest';
import { handleWahaWebhook } from '../../webhook/waha';
import { handleWhatsAppCloudWebhook } from '../../webhook/whatsapp-cloud';
import { whatsappCloudCapability } from '../../../src/lib/isolation/whatsappCloud';
import { afterInbound, broadcastsOn } from './automation';
import { advanceRun, flowsOnInbound, runDueFlows, startFlowByPerson } from './flows';
import { runClaimedAgent } from '../appAgent/runtime';
import type { CloudLineRecord } from './lines';

const OFFICIAL = f.official as unknown as CloudLineRecord;
const LINE = 'app_sales';
let db: PGlite;
const q = async <T = Record<string, unknown>>(sql: string, args: unknown[] = []) => (await db.query<T>(sql, args)).rows;
const scalar = async <T = unknown>(sql: string, args: unknown[] = []): Promise<T> => Object.values((await q<Record<string, T>>(sql, args))[0] ?? { v: null })[0] as T;
const as = async <T>(user: string, run: () => Promise<T>): Promise<T> => {
  await db.exec(`SET ROLE authenticated; SELECT set_config('test.auth_uid','${user}',false);`);
  try { return await run(); } finally { await db.exec(`RESET ROLE; SELECT set_config('test.auth_uid','',false);`); }
};

// Made-up numbers: +1 202 555 01xx, with digits after them so that each test has its own.
let seq = 100;
const number = () => `1202555${String((seq += 1)).padStart(4, '0')}@c.us`;
/** One moment for a whole test: a message sent again carries the time it had, however long the test took to get there. */
let moment = Math.floor(Date.now() / 1000) * 1000;
const second = () => moment;
const at = (secondsAgo: number) => new Date(second() - secondsAgo * 1000);
/** A client with one conversation per number. */
async function client(numbers = 1, owner?: string) {
  const id = crypto.randomUUID();
  await q(`insert into records(id,model_id,data) select $1,id,$2::jsonb from models where name='clients'`, [id, JSON.stringify({ client_name: 'Test client', initial_action: 'none', ...(owner ? { client_owner: owner } : {}) })]);
  const chats: string[] = [];
  for (let i = 0; i < numbers; i += 1) {
    const wid = number();
    await q(`insert into records(id,model_id,data) select $1,id,$2::jsonb from models where name='chats'`, [uuidV5FromWidSync(wid), JSON.stringify({ wid, client_link: id })]);
    chats.push(wid);
  }
  return { id, chats, chat: chats[0]! };
}

let events = 0;
interface Says { text?: string; ago?: number; id?: string; session?: string; out?: boolean; payload?: Record<string, unknown>; event?: string }
/** One delivery from the gateway, signed as it signs them. */
async function gateway(chat: string, says: Says): Promise<{ status: number; id: string }> {
  const id = says.id ?? `${says.out ? 'true' : 'false'}_${chat}_T${(events += 1)}`;
  const body = JSON.stringify({
    event: says.event ?? 'message.any', id: `e${(events += 1)}`, session: says.session ?? LINE,
    payload: { id, from: chat, fromMe: says.out === true, body: says.text ?? null, timestamp: at(says.ago ?? 0).getTime() / 1000, ...says.payload },
  });
  const res = await handleWahaWebhook(new Request('https://app.invalid/api/webhook/waha', { method: 'POST', body, headers: { 'x-webhook-hmac': createHmac('sha512', 'fixture-secret').update(body).digest('hex') } }));
  return { status: res.status, id };
}
const wrote = (chat: string, text: string) => q(`insert into chat_messages(id,device_id,chat_wid,flow,kind,body,date) values ($1,'app_cloud_a',$2,'in','text',$3,now())`, [`stored.${(events += 1)}`, chat, text]);
/** One message on the official line, stored first as the webhook stores it. */
const official = async (chat: string, text: string, ago = 0) => {
  await wrote(chat, text);
  await afterInbound(OFFICIAL, { type: 'text', text, messageId: `wamid.${(events += 1)}`, fromPhone: chat.split('@')[0], sentAt: at(ago).toISOString(), profileName: 'Test' } as never, chat);
};
/** One delivery from Meta, signed as Meta signs it, with one or more messages in it. */
async function meta(messages: Array<{ chat: string; text: string; ago?: number; id: string }>): Promise<number> {
  const body = JSON.stringify({ object: 'whatsapp_business_account', entry: [{ id: 'account', changes: [{ field: 'messages', value: {
    messaging_product: 'whatsapp', metadata: { display_phone_number: '12025550190', phone_number_id: '1' },
    contacts: messages.map((m) => ({ profile: { name: 'Test' }, wa_id: m.chat.split('@')[0] })),
    messages: messages.map((m) => ({ from: m.chat.split('@')[0], id: m.id, timestamp: String(at(m.ago ?? 0).getTime() / 1000), type: 'text', text: { body: m.text } })),
  } }] }] });
  return (await handleWhatsAppCloudWebhook(new Request('https://app.invalid/api/webhook/whatsapp-cloud', { method: 'POST', body, headers: { 'x-hub-signature-256': `sha256=${createHmac('sha256', 'fixture-secret').update(body).digest('hex')}` } }))).status;
}
const stop = async (chat: string) => (await q<{ source: string; opted_out_at: Date; confirmation_ref: string | null }>('select source, opted_out_at, confirmation_ref from app_whatsapp_opt_outs where chat_wid=$1', [chat]))[0] ?? null;
/** The assistant takes up what waits for it in this chat; null when there is nothing it may do. */
const claimFor = async (chat: string) => {
  await q(`update app_wa_agent_jobs set status='suppressed' where chat_wid<>$1 and status in ('queued','running')`, [chat]);
  await q(`update app_wa_agent_jobs set run_after=now()-interval '1 second' where chat_wid=$1`, [chat]);
  return scalar<{ id: string; token: string } | null>('select public.app_wa_agent_claim()');
};
const told = (chat: string) => f.gateway.mock.calls.filter(([m]) => m.phone === chat).length;
const sentByMeta = () => f.meta.mock.calls.map((call) => call[1].body);
const near = (date: Date, secondsAgo: number) => expect(Math.abs(date.getTime() - at(secondsAgo).getTime())).toBeLessThan(3000);

const GRAPH = { version: 1, start: 'a', nodes: [{ id: 'a', type: 'text', text: 'One', next: 'b' }, { id: 'b', type: 'text', text: 'Two', next: 'c' }, { id: 'c', type: 'text', text: 'Three', next: null }] };
let flow = '';
let start: unknown;
const run = (chat: string, status: string, startedAgo: number, dueAgo: number | null = null) => scalar<string>(`insert into app_whatsapp_flow_runs(flow_id,flow_version,session_name,chat_wid,trigger,status,state,started_at,wake_at)
  values ($1,1,'app_cloud_a',$2,'first_message',$3,$4,$5,$6) returning id`, [flow, chat, status, JSON.stringify(start), at(startedAgo).toISOString(), dueAgo === null ? null : at(dueAgo).toISOString()]);
const runOf = async (id: string) => (await q(`select status, last_error, ended_at is not null as ended, wake_at, lease_until, lease_token from app_whatsapp_flow_runs where id=$1`, [id]))[0]!;
const ENDED = { status: 'stopped', last_error: 'opted_out', ended: true, wake_at: null, lease_until: null, lease_token: null };
const OLD_STOP = '12025550100@c.us';

beforeAll(async () => {
  process.env.WAHA_WEBHOOK_SECRET = 'fixture-secret';
  process.env.APP_WA_CLOUD_APP_SECRET = 'fixture-secret';
  db = await bootBeforeStop();
  f.db = db;
  f.client = supabaseOver(() => db, f.broken);
  await q(`insert into app_whatsapp_opt_outs(chat_wid, source) values ($1, 'keyword')`, [OLD_STOP]);
  await db.exec(STOP_MIGRATION());
  // The runner reads the answer a paused line keeps (20261218700000); this chain stops before that migration.
  await db.exec('ALTER TABLE app_whatsapp_flow_runs ADD COLUMN IF NOT EXISTS held_input jsonb');
  await db.exec(`INSERT INTO app_whatsapp_connections(session_name,expected_phone,purpose,pairing_enabled,paired_phone,inbound_enabled) VALUES ('${LINE}','+12025550190','sales',true,'+12025550190',true);
    INSERT INTO whatsapp_numbers(device_id, phone, session_name, is_operations) VALUES ('${LINE}','+12025550190','${LINE}',false),('app_ops','+12025550191','app_ops',true);
    CREATE TABLE IF NOT EXISTS office_outreach_settings(id int, device_id text); INSERT INTO office_outreach_settings VALUES (1,'app_outreach');`);
  await q(`update app_whatsapp_connections set pairing_enabled=true, paired_phone=expected_phone, inbound_enabled=true where session_name='app_cloud_a'`);
  await q(`update app_wa_agent_policy set config=config||'{"mode":"on","schedule_mode":"always","max_turns":20}'`);
  const project = crypto.randomUUID();
  await q(`insert into records(id,model_id,data) select $1,id,'{"project_name":"Synthetic Project"}' from models where name='all_projects'`, [project]);
  await q('insert into app_wa_agent_projects(project_id,enabled) values($1,true)', [project]);
  flow = await scalar(`insert into app_whatsapp_flows(name_en,status,published_graph,published_triggers,published_version) values ('Test','active',$1,$2,1) returning id`,
    [JSON.stringify(GRAPH), JSON.stringify([{ type: 'keyword', match: 'exact', keywords: ['prices'] }, { type: 'manual' }])]);
  const { newRunState } = await import('../../../src/lib/whatsappFlows/engine');
  start = newRunState(GRAPH as never);
  const sales = await scalar<string>("select id from app_workspaces where kind='sales'");
  const role = await scalar<string>("select id from app_workspace_roles where workspace_id=$1 and key='agent'", [sales]);
  for (const person of [PEOPLE.agent, PEOPLE.other]) await as(PEOPLE.owner, () => scalar('select public.app_access_save($1,$2,$3)', [sales, 'member_save', JSON.stringify({ user_id: person, role_ids: [role] })]));
}, 180_000);
afterAll(async () => { await db?.close(); });
beforeEach(async () => {
  moment = Math.floor(Date.now() / 1000) * 1000;
  f.broken.clear();
  f.beforeMeta = null;
  f.gateway.mockReset().mockImplementation(async () => ({ wid: `true_out_${(events += 1)}`, status: 'sent', reference: null }));
  f.meta.mockReset().mockImplementation(async () => { await f.beforeMeta?.(); return { wid: `wamid.out.${(events += 1)}` }; });
  f.bump.mockReset().mockResolvedValue(undefined);
  await db.exec('DELETE FROM app_whatsapp_flow_runs');
});

describe('a stop on a gateway line', () => {
  it.each(['stop', 'STOP!', 'إيقاف', 'ايقاف.', 'unsubscribe', 'إلغاء الاشتراك'])('«%s» is saved at the time it was sent and confirmed once', async (text) => {
    const c = await client();
    const { status, id } = await gateway(c.chat, { text, ago: 30 });
    expect(status).toBe(200);
    const saved = (await stop(c.chat))!;
    expect(saved).toMatchObject({ source: 'keyword', confirmation_ref: `optout:${id}` });
    near(saved.opted_out_at, 30);
    expect(f.gateway.mock.calls).toEqual([[{ deviceId: LINE, phone: c.chat, body: STOP_CONFIRMATION, reference: `optout:${id}` }]]);
    expect(await q(`select send_source, body from chat_messages where chat_wid=$1 and flow='out'`, [c.chat])).toEqual([{ send_source: 'opt_out', body: STOP_CONFIRMATION }]);
  });

  it('answers with the approved words', () => {
    expect(STOP_CONFIRMATION).toBe("تم إيقاف رسائلنا التلقائية لك. للعودة اكتب: اشتراك\nWe've stopped our automatic messages to you. To get them again, reply START.");
    // The assistant tells a confirmation from an answer of its own by how it opens, also the one official lines sent before.
    for (const text of [STOP_CONFIRMATION, 'تم إيقاف رسائلنا الجماعية لك. للعودة اكتب: اشتراك\nYou will not receive our broadcasts any more. To join again, reply START.']) {
      expect(text.startsWith('تم إيقاف رسائلنا ')).toBe(true);
      expect(isStopConfirmation(text)).toBe(true);
    }
  });

  it.each<[string, (chat: string) => Promise<unknown>]>([
    ['the assistant has the chat', async () => {}],
    ['the assistant is off', () => q(`update app_wa_agent_policy set config=config||'{"mode":"off"}'`)],
    ['the assistant is in test mode', () => q(`update app_wa_agent_policy set config=config||'{"mode":"test"}'`)],
    ['the assistant is in the emergency stop', () => q('update app_wa_agent_policy set runtime_enabled=false')],
    ['the assistant is paused', (chat) => q(`update app_wa_agent_conversations set status='paused' where chat_wid=$1`, [chat])],
    ['a colleague has the chat', (chat) => gateway(chat, { text: 'I am with you', out: true })],
  ])('is saved and confirmed while %s', async (_name, prepare) => {
    const c = await client();
    await gateway(c.chat, { text: 'Hello', ago: 60 });
    await prepare(c.chat);
    try {
      expect((await gateway(c.chat, { text: 'stop' })).status).toBe(200);
      expect(await stop(c.chat)).not.toBeNull();
      expect(told(c.chat)).toBe(1);
    } finally { await q(`update app_wa_agent_policy set runtime_enabled=true, config=config||'{"mode":"on"}'`); }
  });

  it('covers every chat of the customer, with one answer, where they wrote', async () => {
    const c = await client(3);
    await gateway(c.chats[1]!, { text: 'stop' });
    for (const chat of c.chats) expect(await stop(chat)).not.toBeNull();
    expect(f.gateway).toHaveBeenCalledTimes(1);
    expect(told(c.chats[1]!)).toBe(1);
    // Already stopped: the other number gets no answer either.
    await gateway(c.chats[0]!, { text: 'stop' });
    expect(f.gateway).toHaveBeenCalledTimes(1);
  });

  it('is seen by the salesperson on every chat of their client, and by nobody without the client', async () => {
    const c = await client(2, PEOPLE.agent);
    await gateway(c.chat, { text: 'stop', ago: 20 });
    const seen = (person: string) => as(person, async () => (await q<{ chat_wid: string }>('select chat_wid from app_whatsapp_opt_outs where chat_wid = any ($1) order by chat_wid', [c.chats])).map((r) => r.chat_wid));
    expect(await seen(PEOPLE.agent)).toEqual([...c.chats].sort());
    expect(await seen(PEOPLE.other)).toEqual([]);
    // A row saved without its record is repaired by the next stop.
    await q('update app_whatsapp_opt_outs set chat_record_id=null where chat_wid = any ($1)', [c.chats]);
    expect(await seen(PEOPLE.agent)).toEqual([]);
    await gateway(c.chat, { text: 'stop' });
    expect(await seen(PEOPLE.agent)).toEqual([...c.chats].sort());
    // Also by one that is not newer, which changes nothing else.
    const before = await stop(c.chat);
    await q('update app_whatsapp_opt_outs set chat_record_id=null where chat_wid = any ($1)', [c.chats]);
    await gateway(c.chat, { text: 'stop', ago: 15 });
    expect(await seen(PEOPLE.agent)).toEqual([...c.chats].sort());
    expect(await stop(c.chat)).toEqual(before);
    expect(told(c.chat)).toBe(1);
  });

  it('works for a number with no client', async () => {
    const chat = number();
    await gateway(chat, { text: 'stop' });
    expect(await stop(chat)).not.toBeNull();
  });

  const inside = (key: string, value: unknown): Says => ({ text: 'stop', payload: { _data: { Message: { [key]: value } } } });
  it.each<[string, Says, string?]>([
    ['a longer message', { text: 'stop by tomorrow' }],
    ['a longer Arabic message', { text: 'إيقاف الموعد' }],
    ['our own message', { text: 'stop', out: true }],
    ['the operations line', { text: 'stop', session: 'app_ops' }],
    ['the outreach line', { text: 'stop', session: 'app_outreach' }],
    ['a picture with the word', { text: 'stop', payload: { hasMedia: true, media: { mimetype: 'image/jpeg' } } }],
    ['a voice note', { text: 'stop', payload: { hasMedia: true, media: { mimetype: 'audio/ogg' } } }],
    ['a tapped button', inside('buttonsResponseMessage', { selectedDisplayText: 'stop' })],
    ['a template button', inside('templateButtonReplyMessage', { selectedDisplayText: 'stop' })],
    ['a list row', inside('listResponseMessage', { title: 'stop' })],
    ['a list row in a disappearing chat', inside('ephemeralMessage', { message: { listResponseMessage: { title: 'stop' } } })],
    ['an edit that arrives as a message', inside('editedMessage', { message: { conversation: 'stop' } })],
    ['a group', { text: 'stop' }, '120363000000000001@g.us'],
  ])('does not count in %s', async (_name, says, group) => {
    const chat = group ?? (await client()).chat;
    await gateway(chat, says);
    expect(await stop(chat)).toBeNull();
    expect(f.gateway).not.toHaveBeenCalled();
  });
  it('does not count as a reaction or an edit', async () => {
    const c = await client();
    const { id } = await gateway(c.chat, { text: 'Hello' });
    await gateway(c.chat, { event: 'message.reaction', payload: { reaction: { text: 'stop', messageId: id } } });
    await gateway(c.chat, { event: 'message.edited', payload: { editedMessageId: id, body: 'stop' } });
    expect(await stop(c.chat)).toBeNull();
  });
  it('counts in a typed message WhatsApp wraps', async () => {
    const c = await client();
    await gateway(c.chat, inside('ephemeralMessage', { message: { extendedTextMessage: { text: 'stop' } } }));
    expect(await stop(c.chat)).not.toBeNull();
  });

  it('reads the company\'s own words, and the built-in ones when those cannot be read', async () => {
    const c = await client();
    await q(`update app_wa_agent_rule_settings set opt_out_exact = opt_out_exact || array['كافي رسائل']`);
    f.broken.add('app_wa_agent_rule_settings');
    // A minute later than the last reading, so it is read again.
    const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 61_000);
    try {
      await gateway(c.chat, { text: 'كافي رسائل', ago: 70 });
      expect(await stop(c.chat)).toBeNull();
      f.broken.clear();
      await gateway(c.chat, { text: 'كافي رسائل', ago: 70 });
      expect(await stop(c.chat)).not.toBeNull();
    } finally { clock.mockRestore(); }
    const d = await client();
    f.broken.add('app_wa_agent_rule_settings');
    await gateway(d.chat, { text: 'stop', ago: 10 });
    expect(await stop(d.chat)).not.toBeNull();
    await gateway(d.chat, { text: 'start' });
    expect(await stop(d.chat)).toBeNull();
  });
});

describe('when saving fails', () => {
  it('keeps the message, tells the assistant, asks for it again, and then saves the stop', async () => {
    const c = await client();
    f.broken.add('app_wa_opt_out_file');
    const first = await gateway(c.chat, { text: 'stop', ago: 5 });
    expect(first.status).toBe(503);
    expect(await scalar('select body from chat_messages where id=$1', [first.id])).toBe('stop');
    expect(await scalar('select count(*)::int from app_wa_agent_jobs where chat_wid=$1', [c.chat])).toBe(1);
    expect(await stop(c.chat)).toBeNull();
    f.broken.clear();
    expect((await gateway(c.chat, { text: 'stop', ago: 5, id: first.id })).status).toBe(200);
    expect(await stop(c.chat)).not.toBeNull();
    expect(told(c.chat)).toBe(1);
    // Delivered once more: saved already, and told already.
    await gateway(c.chat, { text: 'stop', ago: 5, id: first.id });
    expect(told(c.chat)).toBe(1);
  });
  it('the assistant, which reads the stop itself, saves and confirms it, and the resend confirms nothing', async () => {
    const c = await client();
    f.broken.add('app_wa_opt_out_file');
    const first = await gateway(c.chat, { text: 'stop', ago: 5 });
    expect(first.status).toBe(503);
    const job = await claimFor(c.chat);
    const turn = await runClaimedAgent(f.client as never, job!, async () => { throw new Error('No model is called for a stop'); });
    expect(turn).toMatchObject({ committed: true, stopped: true });
    expect(await stop(c.chat)).not.toBeNull();
    expect(told(c.chat)).toBe(1);
    f.broken.clear();
    expect((await gateway(c.chat, { text: 'stop', ago: 5, id: first.id })).status).toBe(200);
    expect(told(c.chat)).toBe(1);
  });
  it('a failed confirmation undoes nothing, is not tried again by itself, and the next stop is answered', async () => {
    const c = await client();
    f.gateway.mockRejectedValueOnce(new Error('line down'));
    const { status, id } = await gateway(c.chat, { text: 'stop', ago: 20 });
    expect(status).toBe(200);
    expect(await stop(c.chat)).toMatchObject({ confirmation_ref: `failed:${id}` });
    await gateway(c.chat, { text: 'stop', ago: 20, id });
    await confirmStop(LINE, c.chat, id);
    expect(told(c.chat)).toBe(1);
    await gateway(c.chat, { text: 'stop', ago: 10 });
    expect(told(c.chat)).toBe(2);
    await gateway(c.chat, { text: 'stop' });
    expect(told(c.chat)).toBe(2);
  });
});

describe('a confirmation that cannot go', () => {
  it.each(['The line is not linked', 'WhatsApp sending has not been activated.'])('(%s) leaves the stop saved and the webhook content', async (why) => {
    const c = await client();
    f.gateway.mockRejectedValueOnce(new Error(why));
    const { status, id } = await gateway(c.chat, { text: 'stop' });
    expect(status).toBe(200);
    expect(await stop(c.chat)).toMatchObject({ confirmation_ref: `failed:${id}` });
    expect(await q(`select 1 from chat_messages where chat_wid=$1 and flow='out'`, [c.chat])).toEqual([]);
  });
  it.each([['gateway', 'a gateway line'], ['meta', 'an official line']] as const)('waits ten seconds at most (%s)', async (kind) => {
    const c = await client();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      f[kind].mockImplementationOnce(() => new Promise(() => {}));
      let done = false;
      const work = (kind === 'gateway' ? gateway(c.chat, { text: 'stop' }) : official(c.chat, 'stop')).then(() => { done = true; });
      await vi.waitFor(() => { if (f[kind].mock.calls.length === 0) throw new Error('not sent yet'); }, { interval: 1 });
      await vi.advanceTimersByTimeAsync(9_900);
      expect(done).toBe(false);
      await vi.advanceTimersByTimeAsync(200);
      await work;
    } finally { vi.useRealTimers(); }
    expect((await stop(c.chat))!.confirmation_ref).toMatch(/^failed:/);
  });
  it('but went out after its time ran out is still ours when its echo comes', async () => {
    const c = await client();
    await gateway(c.chat, { text: 'Hello', ago: 60 });
    f.gateway.mockRejectedValueOnce(new Error('no answer within 10 seconds'));
    await gateway(c.chat, { text: 'stop' });
    await gateway(c.chat, { text: STOP_CONFIRMATION, out: true });
    expect(await scalar('select count(*)::int from app_wa_agent_conversations where chat_wid=$1 and status=$2', [c.chat, 'human'])).toBe(0);
    expect(await q(`select send_source from chat_messages where chat_wid=$1 and flow='out'`, [c.chat])).toEqual([{ send_source: 'opt_out' }]);
  });
});

describe('stop and start', () => {
  it('start brings the customer back on every chat, and an older stop that comes late is ignored', async () => {
    const c = await client(2);
    await gateway(c.chat, { text: 'stop', ago: 60 });
    await gateway(c.chat, { text: 'اشتراك', ago: 30 });
    for (const chat of c.chats) expect(await stop(chat)).toBeNull();
    await gateway(c.chat, { text: 'stop', ago: 45 });
    expect(await stop(c.chat)).toBeNull();
    expect(told(c.chat)).toBe(1);
    await gateway(c.chat, { text: 'stop', ago: 10 });
    expect(await stop(c.chat)).not.toBeNull();
    expect(told(c.chat)).toBe(2);
  });
  it('a start that comes before its older stop still wins, and an old start does not lift a newer stop', async () => {
    const c = await client();
    await gateway(c.chat, { text: 'start', ago: 10 });
    await gateway(c.chat, { text: 'stop', ago: 40 });
    expect(await stop(c.chat)).toBeNull();
    expect(told(c.chat)).toBe(0);
    await gateway(c.chat, { text: 'stop', ago: 5 });
    await gateway(c.chat, { text: 'start', ago: 8 });
    expect(await stop(c.chat)).not.toBeNull();
  });
  it('a second stop renews the time, and an older one does not turn it back', async () => {
    const c = await client();
    await gateway(c.chat, { text: 'stop', ago: 100 });
    await gateway(c.chat, { text: 'stop', ago: 10 });
    const renewed = (await stop(c.chat))!.opted_out_at;
    near(renewed, 10);
    await gateway(c.chat, { text: 'stop', ago: 50 });
    expect((await stop(c.chat))!.opted_out_at).toEqual(renewed);
    expect(told(c.chat)).toBe(1);
  });
  it('a clock running ahead cannot put a stop in the future', async () => {
    const c = await client();
    await gateway(c.chat, { text: 'stop', ago: -600 });
    expect(await scalar('select opted_out_at <= now() from app_whatsapp_opt_outs where chat_wid=$1', [c.chat])).toBe(true);
  });
  it('stays undone by a colleague when the same stop comes again, and a new stop after it counts', async () => {
    const undo = (chat: string) => as(PEOPLE.agent, () => scalar('select public.app_wa_opt_back_staff($1)', [chat]));
    const c = await client(2, PEOPLE.agent);
    const first = await gateway(c.chat, { text: 'stop', ago: 40 });
    await undo(c.chat);
    await gateway(c.chat, { text: 'stop', ago: 40, id: first.id });
    for (const chat of c.chats) expect(await stop(chat)).toBeNull();
    await gateway(c.chat, { text: 'stop', ago: 30 });
    await gateway(c.chat, { text: 'stop', ago: 20 });
    await undo(c.chat);
    await gateway(c.chat, { text: 'stop', ago: 30 });
    expect(await stop(c.chat)).toBeNull();
    // One second after the newest stop undone: the very same time as the way back, and it counts.
    await gateway(c.chat, { text: 'stop', ago: 19 });
    expect(await stop(c.chat)).not.toBeNull();
  });
  it('a stop and a start both still reach the assistant, after they are saved', async () => {
    const c = await client();
    const order: string[] = [];
    const real = f.client as { rpc: (name: string, args: Record<string, unknown>) => unknown };
    f.client = { ...real, rpc: (name: string, args: Record<string, unknown>) => { order.push(name); return real.rpc(name, args); } };
    try {
      await gateway(c.chat, { text: 'stop', ago: 20 });
      await gateway(c.chat, { text: 'start' });
    } finally { f.client = real; }
    expect(order).toEqual(['app_wa_opt_out_file', 'app_wa_agent_enqueue', 'app_wa_opt_back_keyword', 'app_wa_agent_enqueue']);
  });
  it('after a start the assistant may answer again', async () => {
    const c = await client();
    await gateway(c.chat, { text: 'Hello', ago: 60 });
    await gateway(c.chat, { text: 'stop', ago: 30 });
    await gateway(c.chat, { text: 'start' });
    expect(await scalar(`select count(*)::int from app_wa_agent_jobs where chat_wid=$1 and status='queued'`, [c.chat])).toBe(1);
  });
  it.each(['start', 'اشتراك'])('a start that cannot be saved («%s») is asked for again, and the assistant hears of it once, when it is saved', async (word) => {
    const c = await client();
    const queued = () => scalar<number>(`select count(*)::int from app_wa_agent_jobs where chat_wid=$1 and status='queued'`, [c.chat]);
    await gateway(c.chat, { text: 'Hello', ago: 60 });
    await gateway(c.chat, { text: 'stop', ago: 20 });
    // The message from before the stop gets no answer any more.
    expect(await claimFor(c.chat)).toBeNull();
    expect(await queued()).toBe(0);
    f.broken.add('app_wa_opt_back_keyword');
    const back = await gateway(c.chat, { text: word });
    expect(back.status).toBe(503);
    expect(await queued()).toBe(0);
    f.broken.clear();
    expect((await gateway(c.chat, { text: word, id: back.id })).status).toBe(200);
    expect(await stop(c.chat)).toBeNull();
    expect(await queued()).toBe(1);
    await gateway(c.chat, { text: word, id: back.id });
    expect(await queued()).toBe(1);
  });
});

describe('the confirmation', () => {
  it('asked for by the assistant goes once, and never to someone already stopped', async () => {
    const c = await client();
    await q(`insert into app_whatsapp_opt_outs(chat_wid, source, opted_out_at) values ($1,'keyword',now() - interval '1 minute')`, [c.chat]);
    await Promise.all([confirmStop(LINE, c.chat, 'm1'), confirmStop(LINE, c.chat, 'm1'), confirmStop(LINE, c.chat, 'm2')]);
    expect(told(c.chat)).toBe(1);
    await q('update app_whatsapp_opt_outs set opted_out_at=now() where chat_wid=$1', [c.chat]);
    await confirmStop(LINE, c.chat, 'm3');
    expect(told(c.chat)).toBe(1);
    // A stop from before this release, and one a person recorded.
    await confirmStop(LINE, OLD_STOP, 'm4');
    const p = await client();
    await q(`insert into app_whatsapp_opt_outs(chat_wid, source, opted_out_at) values ($1,'person',now() - interval '1 minute')`, [p.chat]);
    await confirmStop(LINE, p.chat, 'm5');
    await gateway(p.chat, { text: 'stop' });
    expect(f.gateway).toHaveBeenCalledTimes(1);
  });
  describe('owed until someone gives it', () => {
    /** The assistant's stop as its turn saves it: a row for every chat of the customer, nobody told yet. */
    const assistantStops = (chats: string[], secondsAgo: number) => q(`insert into app_whatsapp_opt_outs(chat_wid, source, opted_out_at) select x, 'keyword', $2 from unnest($1::text[]) x
      on conflict (chat_wid) do update set opted_out_at = excluded.opted_out_at where app_whatsapp_opt_outs.opted_out_at < excluded.opted_out_at`, [chats, at(secondsAgo).toISOString()]);
    it('a second stop, filed before the assistant asked, gets it, and the assistant then sends none', async () => {
      const c = await client(2);
      await assistantStops(c.chats, 10);
      const { id } = await gateway(c.chat, { text: 'stop' });
      expect(told(c.chat)).toBe(1);
      expect(await stop(c.chat)).toMatchObject({ confirmation_ref: `optout:${id}` });
      await confirmStop(LINE, c.chat, 'first');
      expect(f.gateway).toHaveBeenCalledTimes(1);
    });
    it('a second stop the assistant saved itself leaves the first one\'s request standing', async () => {
      const c = await client(2);
      await assistantStops(c.chats, 10);
      await assistantStops(c.chats, 5);
      await Promise.all([confirmStop(LINE, c.chat, 'first'), confirmStop(LINE, c.chat, 'second')]);
      expect(f.gateway).toHaveBeenCalledTimes(1);
    });
    it('never brings a second message on the customer\'s other chats, until they come back', async () => {
      const c = await client(3);
      await assistantStops(c.chats, 30);
      await confirmStop(LINE, c.chats[0]!, 'm1');
      await gateway(c.chats[1]!, { text: 'stop', ago: 20 });
      await assistantStops(c.chats, 15);
      await confirmStop(LINE, c.chats[2]!, 'm3');
      expect(f.gateway).toHaveBeenCalledTimes(1);
      await gateway(c.chat, { text: 'start', ago: 10 });
      await gateway(c.chats[1]!, { text: 'stop' });
      expect(f.gateway).toHaveBeenCalledTimes(2);
      expect(told(c.chats[1]!)).toBe(1);
    });
    it('a failed one is owed on whichever of their chats they write next, once', async () => {
      const c = await client(2);
      await assistantStops(c.chats, 30);
      f.gateway.mockRejectedValueOnce(new Error('line down'));
      await confirmStop(LINE, c.chats[0]!, 'm1');
      await gateway(c.chats[1]!, { text: 'stop', ago: 10 });
      await gateway(c.chats[0]!, { text: 'stop' });
      expect(told(c.chats[0]!)).toBe(1);
      expect(told(c.chats[1]!)).toBe(1);
    });
    it('one the server filed and could not confirm is owed on their other number too, once', async () => {
      const c = await client(3);
      f.gateway.mockRejectedValueOnce(new Error('line down'));
      await gateway(c.chats[0]!, { text: 'stop', ago: 30 });
      await gateway(c.chats[1]!, { text: 'stop', ago: 20 });
      await gateway(c.chats[2]!, { text: 'stop', ago: 10 });
      await gateway(c.chats[0]!, { text: 'stop' });
      expect(c.chats.map(told)).toEqual([1, 1, 0]);
    });
    it('one being sent on a chat holds back the others', async () => {
      const c = await client(2);
      f.gateway.mockImplementationOnce(async () => {
        await gateway(c.chats[1]!, { text: 'stop', ago: 10 });
        await confirmStop(LINE, c.chats[1]!, 'm');
        return { wid: 'true_slow', status: 'sent', reference: null };
      });
      await gateway(c.chats[0]!, { text: 'stop', ago: 20 });
      expect(c.chats.map(told)).toEqual([1, 0]);
    });
    describe('when the one being sent fails', () => {
      /** The first confirmation is being sent on the first chat; `meanwhile` happens, and then it fails. */
      const firstFails = async (chats: string[], meanwhile: () => Promise<unknown>) => {
        f.gateway.mockImplementationOnce(async () => { await meanwhile(); throw new Error('line down'); });
        return gateway(chats[0]!, { text: 'stop', ago: 20 });
      };
      it.each([['the same chat', 0], ['their other number', 1]] as const)('a stop written meanwhile on %s is answered there, once', async (_name, on) => {
        const c = await client(2);
        let second = '';
        await firstFails(c.chats, async () => { second = (await gateway(c.chats[on]!, { text: 'stop', ago: 10 })).id; });
        expect(f.gateway).toHaveBeenCalledTimes(2);
        expect(f.gateway.mock.calls[1]![0]).toMatchObject({ deviceId: LINE, phone: c.chats[on] });
        expect(await stop(c.chats[on]!)).toMatchObject({ confirmation_ref: `optout:${second}` });
        // Told now: nothing more, whoever asks and wherever they write.
        await gateway(c.chats[on]!, { text: 'stop', ago: 10, id: second });
        await confirmStop(LINE, c.chats[on]!, second);
        for (const chat of c.chats) await gateway(chat, { text: 'stop', ago: 5 });
        expect(f.gateway).toHaveBeenCalledTimes(2);
      });
      it('of several, the newest is answered, once', async () => {
        const c = await client(3);
        await firstFails(c.chats, async () => {
          await gateway(c.chats[2]!, { text: 'stop', ago: 5 });
          await gateway(c.chats[1]!, { text: 'stop', ago: 10 });
        });
        expect(c.chats.map(told)).toEqual([1, 0, 1]);
        expect(await q('select 1 from app_whatsapp_opt_outs where chat_wid = any ($1) and confirmation_waiting is not null', [c.chats])).toEqual([]);
      });
      it('a stop the assistant saved and asked for meanwhile is answered', async () => {
        const c = await client(2);
        await firstFails(c.chats, async () => {
          const { id } = await gateway(c.chats[1]!, { text: 'please do not write to me again', ago: 10 });
          await assistantStops(c.chats, 10);
          await confirmStop(LINE, c.chats[1]!, id);
        });
        expect(c.chats.map(told)).toEqual([1, 1]);
      });
      it('an older stop that comes late meanwhile is answered too', async () => {
        const c = await client(2);
        await firstFails(c.chats, async () => { await gateway(c.chats[1]!, { text: 'stop', ago: 30 }); });
        expect(c.chats.map(told)).toEqual([1, 1]);
      });
      it('on an official line it is answered on that line', async () => {
        const c = await client(2);
        await firstFails(c.chats, async () => {
          expect(await meta([{ chat: c.chats[1]!, text: 'stop', ago: 10, id: 'wamid.meanwhile' }])).toBe(200);
        });
        expect(sentByMeta()).toEqual([STOP_CONFIRMATION]);
        expect(f.gateway).toHaveBeenCalledTimes(1);
      });
      it('nobody is answered after they came back meanwhile', async () => {
        const c = await client(2);
        await firstFails(c.chats, async () => {
          await gateway(c.chats[1]!, { text: 'stop', ago: 10 });
          await gateway(c.chats[1]!, { text: 'start', ago: 5 });
        });
        expect(f.gateway).toHaveBeenCalledTimes(1);
        for (const chat of c.chats) expect(await stop(chat)).toBeNull();
      });
      it('the same message delivered again meanwhile is not a second one', async () => {
        const c = await client(2);
        f.gateway.mockImplementationOnce(async () => {
          await gateway(c.chat, { text: 'stop', ago: 20, id: 'first' });
          await confirmStop(LINE, c.chat, 'first');
          throw new Error('line down');
        });
        await gateway(c.chat, { text: 'stop', ago: 20, id: 'first' });
        expect(f.gateway).toHaveBeenCalledTimes(1);
        expect(await stop(c.chat)).toMatchObject({ confirmation_ref: 'failed:first' });
      });
      it('failing again is tried no third time, and the next stop is answered', async () => {
        const c = await client(2);
        f.gateway.mockImplementationOnce(async () => { await gateway(c.chats[1]!, { text: 'stop', ago: 10 }); throw new Error('line down'); })
          .mockImplementationOnce(async () => { await gateway(c.chats[0]!, { text: 'stop', ago: 5 }); throw new Error('line down'); });
        await gateway(c.chats[0]!, { text: 'stop', ago: 20 });
        expect(f.gateway).toHaveBeenCalledTimes(2);
        await gateway(c.chats[0]!, { text: 'stop' });
        expect(f.gateway).toHaveBeenCalledTimes(3);
      });
      it('the second one gets five seconds at most', async () => {
        const c = await client(2);
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
        try {
          f.gateway.mockImplementationOnce(async () => { await gateway(c.chats[1]!, { text: 'stop', ago: 10 }); throw new Error('line down'); }).mockImplementationOnce(() => new Promise(() => {}));
          let done = false;
          const work = gateway(c.chats[0]!, { text: 'stop', ago: 20 }).then(() => { done = true; });
          await vi.waitFor(() => { if (f.gateway.mock.calls.length < 2) throw new Error('not sent yet'); }, { interval: 1 });
          await vi.advanceTimersByTimeAsync(4_900);
          expect(done).toBe(false);
          await vi.advanceTimersByTimeAsync(200);
          await work;
        } finally { vi.useRealTimers(); }
        expect((await stop(c.chats[1]!))!.confirmation_ref).toMatch(/^failed:/);
      });
      it('one that went out hands over to nobody', async () => {
        const c = await client(2);
        f.gateway.mockImplementationOnce(async () => { await gateway(c.chats[1]!, { text: 'stop', ago: 10 }); return { wid: 'true_went', status: 'sent', reference: null }; });
        const { id } = await gateway(c.chats[0]!, { text: 'stop', ago: 20 });
        expect(await scalar('select public.app_wa_opt_out_confirm_next($1,$2)', [c.chats[0], 'another'])).toBeNull();
        expect(await stop(c.chats[0]!)).toMatchObject({ confirmation_ref: `optout:${id}` });
        expect(f.gateway).toHaveBeenCalledTimes(1);
      });
    });
    it.each([['the same stop', 10], ['an older one', 20], ['a newer one', 5]])('the assistant saving %s late, after the server filed and confirmed it, brings no second message', async (_name, secondsAgo) => {
      const c = await client(2);
      await gateway(c.chat, { text: 'stop', ago: 10 });
      // A chat that became the customer's in between: the late save gives it a row of its own, nobody told there.
      const other = number();
      await q(`insert into records(id,model_id,data) select $1,id,$2::jsonb from models where name='chats'`, [uuidV5FromWidSync(other), JSON.stringify({ wid: other, client_link: c.id })]);
      await assistantStops([...c.chats, other], secondsAgo);
      expect(await stop(other)).toMatchObject({ confirmation_ref: null });
      for (const chat of [...c.chats, other]) await confirmStop(LINE, chat, 'late');
      expect(f.gateway).toHaveBeenCalledTimes(1);
      expect(told(c.chat)).toBe(1);
    });
    it('is not owed for a stop from before confirmations, on any of their chats', async () => {
      const c = await client(2);
      await q(`insert into app_whatsapp_opt_outs(chat_wid, source, opted_out_at, confirmation_ref) values ($1,'keyword',now() - interval '1 day','')`, [c.chats[0]]);
      await gateway(c.chats[0]!, { text: 'stop', ago: 20 });
      await gateway(c.chats[1]!, { text: 'stop', ago: 10 });
      await confirmStop(LINE, c.chats[1]!, 'm');
      expect(f.gateway).not.toHaveBeenCalled();
    });
    it('is not owed for a stop a colleague recorded', async () => {
      const c = await client(2);
      await q(`insert into app_whatsapp_opt_outs(chat_wid, source, opted_out_at) values ($1,'person',now() - interval '1 minute')`, [c.chat]);
      await gateway(c.chat, { text: 'stop', ago: 10 });
      await confirmStop(LINE, c.chat, 'm');
      await gateway(c.chats[1]!, { text: 'stop' });
      expect(f.gateway).not.toHaveBeenCalled();
    });
  });
  it('filed by the webhook is not sent again by the assistant', async () => {
    const c = await client();
    const { id } = await gateway(c.chat, { text: 'stop' });
    await confirmStop(LINE, c.chat, id);
    expect(told(c.chat)).toBe(1);
  });
  it('coming back as an echo is not a colleague writing', async () => {
    const c = await client();
    await gateway(c.chat, { text: 'Hello', ago: 60 });
    const before = await scalar('select status from app_wa_agent_conversations where chat_wid=$1', [c.chat]);
    // The echo is here before the send is recorded.
    f.gateway.mockImplementationOnce(async () => {
      const { id } = await gateway(c.chat, { text: STOP_CONFIRMATION, out: true });
      return { wid: id, status: 'sent', reference: null };
    });
    await gateway(c.chat, { text: 'stop' });
    expect(before).toBe('active');
    expect(await scalar('select status from app_wa_agent_conversations where chat_wid=$1', [c.chat])).toBe('active');
    expect(await q(`select send_source, reference like 'optout:%' as ours from chat_messages where chat_wid=$1 and flow='out'`, [c.chat])).toEqual([{ send_source: 'opt_out', ours: true }]);
  });
  it('coming back after its send was recorded is not a colleague writing either', async () => {
    const c = await client();
    await gateway(c.chat, { text: 'Hello', ago: 60 });
    f.gateway.mockResolvedValueOnce({ wid: `true_${c.chat}_ECHO`, status: 'sent', reference: null });
    await gateway(c.chat, { text: 'stop' });
    await gateway(c.chat, { text: STOP_CONFIRMATION, out: true, id: `true_${c.chat}_ECHO` });
    expect(await scalar('select status from app_wa_agent_conversations where chat_wid=$1', [c.chat])).toBe('active');
    expect(await q(`select send_source from chat_messages where chat_wid=$1 and flow='out'`, [c.chat])).toEqual([{ send_source: 'opt_out' }]);
  });
  it('copied by a colleague with no stop there is a colleague writing', async () => {
    const c = await client();
    await gateway(c.chat, { text: 'Hello', ago: 60 });
    await gateway(c.chat, { text: STOP_CONFIRMATION, out: true });
    expect(await scalar('select status from app_wa_agent_conversations where chat_wid=$1', [c.chat])).toBe('human');
  });
});

describe('the official line', () => {
  it('saves for every chat, answers once in the same words as every line, and start goes through the way back', async () => {
    const c = await client(2);
    await official(c.chat, 'stop', 30);
    for (const chat of c.chats) expect(await stop(chat)).not.toBeNull();
    await official(c.chat, 'stop', 20);
    expect(f.meta).toHaveBeenCalledTimes(1);
    expect(f.meta.mock.calls[0]![1]).toMatchObject({ phone: `+${c.chat.split('@')[0]}`, body: STOP_CONFIRMATION });
    near((await stop(c.chat))!.opted_out_at, 20);
    await official(c.chat, 'start', 10);
    for (const chat of c.chats) expect(await stop(chat)).toBeNull();
    expect(await scalar('select how from app_whatsapp_opt_backs where chat_wid=$1', [c.chat])).toBe('keyword');
  });
  it('answers once also for a company without broadcasts, and that switches nothing else on', async () => {
    const was = { ...whatsappCloudCapability };
    Object.assign(whatsappCloudCapability, { broadcastsEnabled: false, templateSendingEnabled: false });
    try {
      const c = await client();
      await official(c.chat, 'stop', 30);
      await official(c.chat, 'stop', 20);
      expect(sentByMeta()).toEqual([STOP_CONFIRMATION]);
      expect(broadcastsOn()).toBe(false);
    } finally { Object.assign(whatsappCloudCapability, was); }
  });
  it('saves the stop and sends nothing, on no line, while sending is off for the company', async () => {
    const was = { ...whatsappCloudCapability };
    Object.assign(whatsappCloudCapability, { sendingEnabled: false });
    try {
      const c = await client();
      await official(c.chat, 'stop', 30);
      expect(await stop(c.chat)).not.toBeNull();
      expect(f.meta).not.toHaveBeenCalled();
      expect(f.gateway).not.toHaveBeenCalled();
      expect(await scalar(`select count(*)::int from chat_messages where chat_wid=$1 and flow='out'`, [c.chat])).toBe(0);
    } finally { Object.assign(whatsappCloudCapability, was); }
  });
});

describe('the official line\'s webhook', () => {
  it.each(['stop messaging', 'وقف الرسائل', 'وقف', 'كافي رسائل'])('reads the same words as a gateway line: «%s»', async (text) => {
    const c = await client();
    expect(await meta([{ chat: c.chat, text, id: `wamid.w${(events += 1)}` }])).toBe(200);
    expect(await stop(c.chat)).not.toBeNull();
  });
  it('asks Meta for a stop it could not save, then saves it and confirms it once', async () => {
    const [c, other] = [await client(), await client()];
    const delivery = [{ chat: other.chat, text: 'prices', ago: 20, id: `wamid.p${(events += 1)}` }, { chat: c.chat, text: 'stop', ago: 10, id: `wamid.s${(events += 1)}` }];
    f.broken.add('app_wa_opt_out_file');
    expect(await meta(delivery)).toBe(503);
    expect(await stop(c.chat)).toBeNull();
    expect(await scalar('select count(*)::int from app_wa_agent_jobs where chat_wid=$1', [c.chat])).toBe(1);
    expect(sentByMeta()).toEqual(['One', 'Two', 'Three']);
    f.broken.clear();
    f.meta.mockClear();
    expect(await meta(delivery)).toBe(200);
    expect(await stop(c.chat)).not.toBeNull();
    // Only the confirmation: the other customer's message starts no second flow, and nobody is queued twice.
    expect(sentByMeta()).toEqual([STOP_CONFIRMATION]);
    expect(await scalar('select count(*)::int from app_whatsapp_flow_runs where chat_wid=$1', [other.chat])).toBe(1);
    expect(await scalar('select count(*)::int from app_wa_agent_jobs where chat_wid = any ($1)', [[c.chat, other.chat]])).toBe(2);
    // Sent once more: saved already, and nothing changes.
    const saved = await q('select * from app_whatsapp_opt_outs where chat_wid=$1', [c.chat]);
    expect(await meta(delivery)).toBe(200);
    expect(f.meta).toHaveBeenCalledTimes(1);
    expect(await q('select * from app_whatsapp_opt_outs where chat_wid=$1', [c.chat])).toEqual(saved);
  });
  it('asks Meta for a start it could not save', async () => {
    const c = await client();
    await meta([{ chat: c.chat, text: 'stop', ago: 20, id: `wamid.a${(events += 1)}` }]);
    const back = [{ chat: c.chat, text: 'start', id: `wamid.b${(events += 1)}` }];
    f.broken.add('app_wa_opt_back_keyword');
    const queued = () => scalar<number>(`select count(*)::int from app_wa_agent_jobs where chat_wid=$1 and status='queued'`, [c.chat]);
    expect(await meta(back)).toBe(503);
    expect(await stop(c.chat)).not.toBeNull();
    expect(await queued()).toBe(0);
    f.broken.clear();
    expect(await meta(back)).toBe(200);
    expect(await stop(c.chat)).toBeNull();
    expect(await queued()).toBe(1);
  });
  it('an old stop Meta resends after a start changes nothing', async () => {
    const c = await client();
    const old = [{ chat: c.chat, text: 'stop', ago: 30, id: `wamid.o${(events += 1)}` }];
    await meta(old);
    await meta([{ chat: c.chat, text: 'start', ago: 10, id: `wamid.n${(events += 1)}` }]);
    expect(await meta(old)).toBe(200);
    expect(await stop(c.chat)).toBeNull();
  });
});

describe('flows', () => {
  it('waiting for an answer, on a timer or running end with the stop, on every chat of the customer', async () => {
    const c = await client(3);
    const runs = [await run(c.chats[0]!, 'waiting_reply', 60), await run(c.chats[1]!, 'waiting_timer', 60, -600), await run(c.chats[2]!, 'running', 60, 10)];
    const other = await run((await client()).chat, 'waiting_reply', 60);
    await gateway(c.chat, { text: 'stop' });
    for (const id of runs) expect(await runOf(id)).toEqual(ENDED);
    expect(await runOf(other)).toMatchObject({ status: 'waiting_reply', ended: false });
  });
  it('end whoever wrote the stop, also when it is renewed', async () => {
    const c = await client();
    const first = await run(c.chat, 'waiting_reply', 60);
    await q(`insert into app_whatsapp_opt_outs(chat_wid, source, opted_out_at) values ($1,'person',now() - interval '30 seconds')`, [c.chat]);
    expect(await runOf(first)).toEqual(ENDED);
    const again = await run(c.chat, 'waiting_reply', 10);
    await q(`update app_whatsapp_opt_outs set note='x' where chat_wid=$1`, [c.chat]);
    expect(await runOf(again)).toMatchObject({ status: 'waiting_reply' });
    await q('update app_whatsapp_opt_outs set opted_out_at = now() where chat_wid=$1', [c.chat]);
    expect(await runOf(again)).toEqual(ENDED);
  });
  it('started by the customer after their stop are answered and run on', async () => {
    const c = await client();
    await official(c.chat, 'stop', 30);
    f.meta.mockClear();
    await official(c.chat, 'prices', 10);
    expect(sentByMeta()).toEqual(['One', 'Two', 'Three']);
    const waiting = await run(c.chat, 'waiting_timer', 10, 1);
    expect(await runDueFlows()).toBe(1);
    expect(await runOf(waiting)).toMatchObject({ status: 'done' });
  });
  it('left over from before the stop are ended by the timer, not handed out', async () => {
    const c = await client();
    await official(c.chat, 'stop', 30);
    const left = await run(c.chat, 'waiting_timer', 60, 1);
    f.meta.mockClear();
    expect(await runDueFlows()).toBe(0);
    expect(await runOf(left)).toEqual(ENDED);
    expect(f.meta).not.toHaveBeenCalled();
  });
  it('in the middle of sending do not send the next step, nor write anything back', async () => {
    const c = await client();
    const id = await run(c.chat, 'running', 60, 1);
    await wrote(c.chat, 'Hello');
    let sends = 0;
    f.beforeMeta = async () => { sends += 1; if (sends === 2) { f.beforeMeta = null; await official(c.chat, 'stop'); } };
    await runDueFlows();
    expect(sentByMeta()).toEqual(['One', 'Two', STOP_CONFIRMATION]);
    expect(await runOf(id)).toEqual(ENDED);
  });
  it('count from the customer\'s message: one delivered late does not outlive the stop', async () => {
    const c = await client();
    await wrote(c.chat, 'prices');
    f.beforeMeta = async () => { f.beforeMeta = null; await official(c.chat, 'stop', 5); };
    await flowsOnInbound({ line: OFFICIAL, chatWid: c.chat, chatRecordId: null, contactName: null, messageId: 'm', sentAt: at(60).toISOString(), text: 'prices', choiceId: null, buttonPayload: null, adId: null, fromAd: false });
    expect(sentByMeta()).toEqual(['One', STOP_CONFIRMATION]);
    expect(await q('select status, last_error from app_whatsapp_flow_runs where chat_wid=$1', [c.chat])).toEqual([{ status: 'stopped', last_error: 'opted_out' }]);
  });
  it('made for an earlier message while the stop was being saved send nothing', async () => {
    const c = await client();
    await wrote(c.chat, 'prices');
    await official(c.chat, 'stop', 5);
    f.meta.mockClear();
    // The earlier message is handled only now: its run is older than the stop, and the stop could not see it.
    await flowsOnInbound({ line: OFFICIAL, chatWid: c.chat, chatRecordId: null, contactName: null, messageId: 'm', sentAt: at(20).toISOString(), text: 'prices', choiceId: null, buttonPayload: null, adId: null, fromAd: false });
    expect(f.meta).not.toHaveBeenCalled();
    expect(await q('select status, last_error, ended_at is not null as ended, lease_token from app_whatsapp_flow_runs where chat_wid=$1', [c.chat])).toEqual([{ status: 'stopped', last_error: 'opted_out', ended: true, lease_token: null }]);
  });
  it('started by a colleague count from now, and a wrong clock never puts a start in the future', async () => {
    const c = await client();
    await wrote(c.chat, 'Hello');
    await startFlowByPerson(flow, OFFICIAL, c.chat, null);
    const d = await client();
    await official(d.chat, 'prices', -600);
    for (const chat of [c.chat, d.chat]) expect(await scalar(`select started_at between now() - interval '5 seconds' and now() + interval '1 second' from app_whatsapp_flow_runs where chat_wid=$1`, [chat])).toBe(true);
  });
  it('send nothing on a lease that is no longer this runner\'s', async () => {
    const c = await client();
    await advanceRun(await run(c.chat, 'running', 60, 1), crypto.randomUUID(), { type: 'none' });
    expect(f.meta).not.toHaveBeenCalled();
  });
});

describe('the migration', () => {
  it('runs twice, changes no stop, and only the server may call its functions', async () => {
    const before = await q('select * from app_whatsapp_opt_outs order by chat_wid');
    await db.exec(STOP_MIGRATION());
    expect(await q('select * from app_whatsapp_opt_outs order by chat_wid')).toEqual(before);
    for (const call of ["app_wa_opt_out_file('x', null, 'm', now(), 'n')", "app_wa_opt_out_confirm('x', 'm')", "app_wa_opt_out_confirm_failed('x', 'm')", "app_wa_opt_out_confirm_next('x', 'm')", 'app_whatsapp_flow_runs_due(1)']) {
      await expect(as(PEOPLE.owner, () => q(`select public.${call}`))).rejects.toThrow(/permission denied/);
    }
    await db.exec('SET ROLE service_role');
    try {
      expect(await scalar("select public.app_wa_opt_out_confirm('none', 'm')")).toBe(false);
      expect(await scalar(`select public.app_wa_opt_out_file('${number()}', null, 'm', now(), 'n')`)).toEqual({ stopped: true, confirm: true });
    } finally { await db.exec('RESET ROLE'); }
  });
});

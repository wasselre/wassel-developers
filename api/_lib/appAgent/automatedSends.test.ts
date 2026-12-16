/**
 * Board step A8: which automated sends pause the WhatsApp assistant, on the real migrations.
 *
 * The pause rule (app_private.wa_agent_block, "a person's message pauses the assistant") counts
 * every outgoing message whose send_source is not 'ai' and that is not one of the assistant's own
 * outbox deliveries. This file pins what that means for each automated sender. Kept on purpose
 * (Saad, 30 Nov 2026): see docs/whatsapp/project-agent-build.md, board step A8.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
// @ts-expect-error A plain script helper, shared with no build.
import { bootAssistantDatabase, uuid } from '../../../scripts/lib/assistant-database.mjs';

let db: PGlite;
const q = async <T = Record<string, unknown>>(sql: string, args: unknown[] = []) => (await db.query<T>(sql, args)).rows;
const scalar = async <T = unknown>(sql: string, args: unknown[] = []): Promise<T> => Object.values((await q<Record<string, T>>(sql, args))[0] ?? { v: null })[0] as T;
const json = (v: unknown) => (v && typeof v === 'object' ? JSON.stringify(v) : v);
const service = async <T>(run: () => Promise<T>): Promise<T> => { await db.exec('SET ROLE service_role'); try { return await run(); } finally { await db.exec('RESET ROLE'); } };
const call = (name: string, ...args: unknown[]) => scalar(`select public.${name}(${args.map((_, i) => `$${i + 1}`).join(',')})`, args.map(json));
const model = (name: string) => scalar<string>('select id from models where name=$1', [name]);
const insert = async (name: string, data: unknown, id: string = crypto.randomUUID()) => { await q('insert into records(id,model_id,data) values($1,$2,$3)', [id, await model(name), JSON.stringify(data)]); return id; };

const LINE = 'app_sales';
const block = (chat: string) => scalar<string | null>('select app_private.wa_agent_block($1,$2)', [LINE, chat]);
const statusOf = (chat: string, line = LINE) => scalar<string>('select status from app_wa_agent_conversations where chat_wid=$1 and session=$2', [chat, line]);
const OTHER = 'app_official';
const blockOn = (line: string, chat: string) => scalar<string | null>('select app_private.wa_agent_block($1,$2)', [line, chat]);

let seq = 9100;
async function customer() {
  const n = seq++;
  const digits = `96650${String(n).padStart(7, '0')}`;
  const client = await insert('clients', { client_name: `Client ${n}`, phone_number: `+${digits}`, initial_action: 'none' });
  const chat = `${digits}@c.us`;
  const record = await insert('chats', { client_link: client, wid: chat });
  const message = async (flow: 'in' | 'out', body: string, source: string | null = null, id = `m-${crypto.randomUUID()}`, line = LINE) => {
    await q('insert into chat_messages(id,device_id,chat_wid,conversation_record_id,flow,kind,body,date,send_source) values($1,$2,$3,$4,$5,$6,$7,$8,$9)', [id, line, chat, record, flow, 'text', body, new Date().toISOString(), source]);
    return id;
  };
  // The customer writes; the assistant is active in this chat.
  const first = await message('in', 'Need three bedrooms');
  const queued = await service(() => call('app_wa_agent_enqueue', LINE, first)) as { queued: boolean };
  expect(queued.queued).toBe(true);
  return { client, chat, message };
}

beforeAll(async () => {
  db = await bootAssistantDatabase('./');
  // 12 Dec: an unconfirmed reply echoed back is the assistant's own (live test on the Wassel line).
  await db.exec(readFileSync('supabase/migrations/20261212100000_wa_agent_own_echo.sql', 'utf8'));
  await db.exec(`INSERT INTO app_whatsapp_connections(session_name,expected_phone,purpose,pairing_enabled,paired_phone,inbound_enabled) VALUES
    ('${LINE}','+966500000000','sales',true,'+966500000000',true),
    ('${OTHER}','+966500000099','sales',true,'+966500000099',true);`);
  const project = await insert('all_projects', { project_name: 'Synthetic Project' }, uuid(100));
  await q('insert into app_wa_agent_projects(project_id,enabled) values($1,true)', [project]);
  await q(`update app_wa_agent_policy set config=config||$1::jsonb`, [JSON.stringify({ mode: 'on', schedule_mode: 'always', max_turns: 20 })]);
}, 120_000);
afterAll(async () => { await db?.close(); });

describe('automated sends and the assistant pause (A8, decision a on 30 Nov 2026: keep as is)', () => {
  // send_source as each sender stamps it today:
  //  flow       official-line WhatsApp Flows (api/_lib/whatsappCloud/flows.ts)
  //  workflow   the Workflows builder's "send WhatsApp message" step (src/lib/workflowEngine.ts → /api/haberchat/messages)
  //  broadcast  official-line campaigns (api/_lib/whatsappCloud/broadcasts.ts)
  //  template   a person's template send (api/whatsapp/cloud-send.ts)
  //  opt_out    the automatic "you are unsubscribed" reply (api/_lib/whatsappCloud/automation.ts)
  //  media_batch scheduled or fanned-out sends through the worker queue (worker/src/index.ts)
  it.each(['flow', 'workflow', 'broadcast', 'template', 'opt_out', 'media_batch'])('a %s message counts as a person and pauses the assistant', async (source) => {
    const c = await customer();
    expect(await block(c.chat)).toBeNull();
    await c.message('out', 'Automated message', source);
    expect(await block(c.chat)).toBe('human');
    // The next customer message is not answered, and the chat is marked as a person's.
    const thanks = await c.message('in', 'Thanks');
    const reply = await service(() => call('app_wa_agent_enqueue', LINE, thanks)) as { queued: boolean; blocked_by?: string };
    expect(reply).toMatchObject({ queued: false, blocked_by: 'human' });
    expect(await statusOf(c.chat)).toBe('human');
  });

  it('the webhook echo of a Flow message pauses at once, too (app_wa_agent_human)', async () => {
    const c = await customer();
    const id = await c.message('out', 'Flow step', 'flow');
    await service(() => call('app_wa_agent_human', LINE, id));
    expect(await statusOf(c.chat)).toBe('human');
    expect(await scalar<number>(`select count(*)::int from app_wa_agent_jobs where chat_wid=$1 and status='queued'`, [c.chat])).toBe(0);
  });

  it('the assistant\'s own messages never pause it (tagged ai, or matched to its outbox)', async () => {
    const c = await customer();
    await c.message('out', 'Assistant reply', 'ai');
    expect(await block(c.chat)).toBeNull();
    // A delivered outbox row whose chat message carries no send_source (an echo that arrived first).
    await q(`update app_wa_agent_jobs set run_after=case when chat_wid=$1 then now()-interval '1 second' else greatest(run_after, now()+interval '1 hour') end where status='queued'`, [c.chat]);
    const job = await service(() => call('app_wa_agent_claim')) as { id: string; token: string };
    await service(() => call('app_wa_agent_commit', job.id, job.token, { reply: 'Happy to help.', actions: [], language: 'en' }));
    await q(`update app_wa_agent_outbox set status='cancelled' where status='pending' and chat_wid<>$1`, [c.chat]);
    const receipt = await service(() => call('app_wa_agent_delivery_claim')) as { id: string; token: string; chat_wid: string };
    expect(receipt.chat_wid).toBe(c.chat);
    await service(() => call('app_wa_agent_delivery_finish', receipt.id, receipt.token, 'wid-assistant-a8', false));
    await c.message('out', 'Happy to help.', null, 'wid-assistant-a8');
    expect(await block(c.chat)).toBeNull();
    await service(() => call('app_wa_agent_human', LINE, 'wid-assistant-a8'));
    expect(await statusOf(c.chat)).toBe('active');
  });

  it('an unconfirmed reply that reached the customer is the assistant\'s own, not a person\'s (live test, 12 Dec)', async () => {
    const c = await customer();
    await q(`update app_wa_agent_jobs set run_after=case when chat_wid=$1 then now()-interval '1 second' else greatest(run_after, now()+interval '1 hour') end where status='queued'`, [c.chat]);
    const job = await service(() => call('app_wa_agent_claim')) as { id: string; token: string };
    await service(() => call('app_wa_agent_commit', job.id, job.token, { reply: 'Your visit is today at 11 am.', actions: [], language: 'en' }));
    await q(`update app_wa_agent_outbox set status='cancelled' where status='pending' and chat_wid<>$1`, [c.chat]);
    const receipt = await service(() => call('app_wa_agent_delivery_claim')) as { id: string; token: string; chat_wid: string };
    expect(receipt.chat_wid).toBe(c.chat);
    // The gateway has not answered yet ('sending'), but the message arrives through the webhook without the ai marker.
    const echo = await c.message('out', 'Your visit is today at 11 am.', null, 'wid-echo-unconfirmed');
    expect(await block(c.chat)).toBeNull();
    // Then the send times out: uncertain, no provider id. The echo handler settles it and keeps the assistant on.
    await service(() => call('app_wa_agent_delivery_finish', receipt.id, receipt.token, null, true));
    expect(await scalar('select status from app_wa_agent_outbox where id=$1', [receipt.id])).toBe('uncertain');
    await service(() => call('app_wa_agent_human', LINE, echo));
    expect(await statusOf(c.chat)).toBe('active');
    expect(await q('select status, provider_id from app_wa_agent_outbox where id=$1', [receipt.id])).toEqual([{ status: 'sent', provider_id: echo }]);
    expect(await scalar('select send_source from chat_messages where id=$1', [echo])).toBe('ai');
    // The customer's next message is answered.
    const next = await c.message('in', 'I want to reserve a unit');
    expect(await service(() => call('app_wa_agent_enqueue', LINE, next))).toMatchObject({ queued: true });
  });

  it('a different text, or a media message, while a reply is unconfirmed still pauses (a person wrote)', async () => {
    const c = await customer();
    await q(`update app_wa_agent_jobs set run_after=case when chat_wid=$1 then now()-interval '1 second' else greatest(run_after, now()+interval '1 hour') end where status='queued'`, [c.chat]);
    const job = await service(() => call('app_wa_agent_claim')) as { id: string; token: string };
    await service(() => call('app_wa_agent_commit', job.id, job.token, { reply: 'Happy to help.', actions: [], language: 'en' }));
    await q(`update app_wa_agent_outbox set status='cancelled' where status='pending' and chat_wid<>$1`, [c.chat]);
    await service(() => call('app_wa_agent_delivery_claim'));
    const person = await c.message('out', 'Hi, this is the sales team.', null);
    expect(await block(c.chat)).toBe('human');
    await service(() => call('app_wa_agent_human', LINE, person));
    expect(await statusOf(c.chat)).toBe('human');
  });
});

describe('a person\'s message pauses the assistant only on its own line (Saad, 8 Dec 2026)', () => {
  // The same customer talks to the assistant on two lines (the Wassel line and the official line).
  async function onBothLines() {
    const c = await customer();
    const other = await c.message('in', 'Hello from the other line', null, undefined, OTHER);
    const queued = await service(() => call('app_wa_agent_enqueue', OTHER, other)) as { queued: boolean };
    expect(queued.queued).toBe(true);
    expect(await blockOn(LINE, c.chat)).toBeNull();
    expect(await blockOn(OTHER, c.chat)).toBeNull();
    return c;
  }

  it.each([null, 'flow'])('a %s message on the other line leaves this line answering', async (source) => {
    const c = await onBothLines();
    const id = await c.message('out', 'A colleague writes on the official line', source, undefined, OTHER);
    expect(await blockOn(OTHER, c.chat)).toBe('human');
    expect(await blockOn(LINE, c.chat)).toBeNull();
    // The webhook echo hands only that line to a person; this line keeps its queued turn.
    await service(() => call('app_wa_agent_human', OTHER, id));
    expect(await statusOf(c.chat, OTHER)).toBe('human');
    expect(await statusOf(c.chat, LINE)).toBe('active');
    expect(await scalar<number>(`select count(*)::int from app_wa_agent_jobs where chat_wid=$1 and session=$2 and status='queued'`, [c.chat, LINE])).toBe(1);
    expect(await scalar<number>(`select count(*)::int from app_wa_agent_jobs where chat_wid=$1 and session=$2 and status='queued'`, [c.chat, OTHER])).toBe(0);
    // The customer writes again on this line: the assistant answers.
    const next = await c.message('in', 'Still there?');
    expect(await service(() => call('app_wa_agent_enqueue', LINE, next))).toMatchObject({ queued: true });
  });

  it('an opt-out on one line still holds on every line', async () => {
    const c = await onBothLines();
    await q('update app_wa_agent_conversations set status=\'stopped\' where chat_wid=$1 and session=$2', [c.chat, OTHER]);
    expect(await blockOn(LINE, c.chat)).toBe('opted_out');
  });
});

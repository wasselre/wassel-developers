/**
 * The chat memory on real turns (12 Dec 2026): runClaimedAgent with the real context, commit and save functions in a
 * throwaway database. The two models are stand-ins. The memory stand-in is honest: its summary lists the code of every
 * message it was given, so "the assistant still knows it" can be checked message by message.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import type { PGlite } from '@electric-sql/pglite';
import type { SupabaseClient } from '@supabase/supabase-js';
// @ts-expect-error A plain script helper, shared with no build.
import { bootAssistantDatabase, PEOPLE, uuid } from '../../../scripts/lib/assistant-database.mjs';
// @ts-expect-error A plain script helper, shared with no build.
import { pgliteService } from '../../../scripts/lib/pglite-service.mjs';
import { contextFromSnapshot, runClaimedAgent } from './runtime.js';
import type { Generate } from './brain.js';
import type { AgentContext } from '../../../src/lib/whatsappAgent/types.js';

let db: PGlite;
let svc: SupabaseClient;
const LINE = 'app_sales';
const q = async <T = Record<string, unknown>>(sql: string, args: unknown[] = []) => (await db.query<T>(sql, args)).rows;
const one = async <T>(sql: string, args: unknown[] = []) => Object.values((await q<Record<string, T>>(sql, args))[0] ?? {})[0] as T;
const insert = async (name: string, data: unknown, id: string = crypto.randomUUID()) => { await q('insert into records(id,model_id,data) values($1,(select id from models where name=$2),$3)', [id, name, JSON.stringify(data)]); return id; };
const call = async <T>(name: string, args: Record<string, unknown>) => { const r = await svc.rpc(name, args); if (r.error) throw new Error(r.error.message); return r.data as T; };

let logs: Array<Record<string, unknown>> = [];
const events = (name: string) => logs.filter((l) => l.event === name);

beforeAll(async () => {
  db = await bootAssistantDatabase('./');
  await db.exec(`
    ALTER TABLE public.chat_messages ADD COLUMN IF NOT EXISTS reference text, ADD COLUMN IF NOT EXISTS media_file_id text;
    CREATE TABLE IF NOT EXISTS public.chat_message_projects (message_wid text PRIMARY KEY, chat_wid text NOT NULL, project_id uuid NOT NULL, created_at timestamptz NOT NULL DEFAULT now());
    CREATE TABLE IF NOT EXISTS public.client_project_interest (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), client_id uuid NOT NULL, project_id uuid NOT NULL, source text NOT NULL, score integer, chat_wid text, suggestion_id uuid,
      detected_at timestamptz NOT NULL DEFAULT now(), portal_done_at timestamptz, portal_result jsonb, officer_done_at timestamptz, officer_result jsonb);
    -- The service role reads every table on a real stack.
    ALTER ROLE service_role BYPASSRLS; GRANT SELECT ON public.chat_messages, public.app_wa_agent_conversations TO service_role;`);
  for (const suffix of ['_wa_agent_memory.sql', '_wa_agent_staff_sends.sql', '_wa_agent_context_voice.sql', '_wa_agent_opt_back.sql'])
    await db.exec(readFileSync('./supabase/migrations/' + readdirSync('./supabase/migrations/').find((n) => n.endsWith(suffix))!, 'utf8'));
  await db.exec(`INSERT INTO app_whatsapp_connections(session_name,expected_phone,purpose,pairing_enabled,paired_phone,inbound_enabled) VALUES
    ('${LINE}','+966500000000','sales',true,'+966500000000',true),('app_second','+966500000009','sales',true,'+966500000009',true);`);
  await q('insert into app_wa_agent_projects(project_id,enabled) values($1,true)', [await insert('all_projects', { project_name: 'Synthetic Project' }, uuid(100))]);
  await q(`update app_wa_agent_policy set config=config||'{"mode":"on","schedule_mode":"always","max_turns":1000}'::jsonb`);
  svc = pgliteService(db) as SupabaseClient;
}, 120_000);
afterAll(async () => { await db?.close(); });
beforeEach(() => {
  logs = [];
  vi.spyOn(console, 'warn').mockImplementation((...args: unknown[]) => { if (args[0] === '[appAgent] chat memory:') logs.push(JSON.parse(String(args[1]))); });
});
afterEach(() => { vi.restoreAllMocks(); });

let seq = 4000;
const START = Date.now() - 5 * 86_400_000;
/** A chat whose messages are numbered: «m1 …», «m2 …». */
async function chat() {
  const n = seq++;
  const wid = `96650${String(n).padStart(7, '0')}@c.us`;
  const client = await insert('clients', { client_name: `Client ${n}`, phone_number: `+${wid.slice(0, 12)}`, initial_action: 'none', client_owner: PEOPLE.agent });
  const record = await insert('chats', { client_link: client, wid });
  let count = 0;
  const codes: string[] = [];
  const add = async (flow: 'in' | 'out', o: { at?: string; text?: string; line?: string } = {}) => {
    const code = `m${++count}`;
    codes.push(code);
    const at = o.at ?? new Date(START + count * 60_000).toISOString();
    await q('insert into chat_messages(id,device_id,chat_wid,conversation_record_id,flow,kind,body,date,created_at,send_source) values($1,$2,$3,$4,$5,$6,$7,$8,$8,$9)',
      [`${wid}_${code}`, o.line ?? LINE, wid, record, flow, 'text', `${code} ${o.text ?? (flow === 'in' ? 'tell me more about this flat' : 'noted, thank you')}`, at, flow === 'out' ? 'ai' : null]);
    return code;
  };
  return { wid, client, codes, add, id: (code: string) => `${wid}_${code}` };
}
type Chat = Awaited<ReturnType<typeof chat>>;
const fill = async (c: Chat, n: number, o: { at?: string } = {}) => { for (let i = 0; i < n; i++) await c.add(i % 2 ? 'out' : 'in', o); };

const codesIn = (text: string) => text.match(/\bm\d+\b/g) ?? [];
type MemoryCall = { previous: string[]; fold: string[] };
/** The memory model's stand-in: the summary is the list of codes it has ever been given. */
const honest = (calls: MemoryCall[] = [], before?: () => Promise<void>) => async (_system: string, user: string) => {
  const input = JSON.parse(user) as { previous_memory: { summary: string; facts: Record<string, unknown> } | null; messages_to_fold: Array<{ text: string }> };
  const previous = codesIn(input.previous_memory?.summary ?? '');
  const fold = input.messages_to_fold.flatMap((m) => codesIn(m.text));
  calls.push({ previous, fold });
  await before?.();
  const budget = [input.previous_memory?.facts.budget, ...input.messages_to_fold.map((m) => m.text.match(/budget is ([\d,]+)/)?.[1])].filter(Boolean).pop() ?? null;
  return JSON.stringify({ summary: [...new Set([...previous, ...fold])].join(' '), facts: { budget } });
};

type Seen = { history: string[]; memory: string[]; facts: Record<string, unknown>; gap: boolean; hidden: string[] };
const claim = async (c: Chat) => {
  await q(`update app_wa_agent_jobs set run_after=case when chat_wid=$1 then now()-interval '1 second' else greatest(run_after, now()+interval '1 hour') end where status='queued'`, [c.wid]);
  return call<{ id: string; token: string }>('app_wa_agent_claim', {});
};
/** One customer message, one real turn, and the assistant's reply in the chat. Returns what the model was shown. */
async function turn(c: Chat, memory: (system: string, user: string) => Promise<string>, o: { text?: string; client?: SupabaseClient } = {}): Promise<Seen> {
  const code = await c.add('in', { text: o.text, at: new Date().toISOString() });
  await call('app_wa_agent_enqueue', { p_session: LINE, p_message: c.id(code) });
  const job = await claim(c);
  let seen: Seen | null = null;
  const agent: Generate = async (request) => {
    const input = JSON.parse((request.messages[0] as { content: string }).content) as { history: Array<{ text: string }>; memory?: { summary: string; facts: Record<string, unknown> }; history_gap?: string };
    const history = input.history.flatMap((m) => codesIn(m.text).slice(0, 1));
    const known = codesIn(input.memory?.summary ?? '');
    seen = { history, memory: known, facts: input.memory?.facts ?? {}, gap: !!input.history_gap, hidden: c.codes.filter((x) => !history.includes(x) && !known.includes(x)) };
    return { content: [{ type: 'text', text: 'Noted, thank you.' }] };
  };
  expect(await runClaimedAgent(o.client ?? svc, job, agent, memory)).toMatchObject({ committed: true });
  await q(`update app_wa_agent_outbox set status='sent' where chat_wid=$1`, [c.wid]);
  await c.add('out', { at: new Date().toISOString() });
  return seen!;
}
const saved = async (c: Chat) => (await one<Record<string, unknown> | null>(`select memory->'summary' m from app_wa_agent_conversations where chat_wid=$1`, [c.wid])) as { summary: string; facts: Record<string, unknown>; covered_until: string } | null;
/** The memory as the code before 12 Dec saved it: no ids, only the time of the last folded message. */
async function oldMemory(c: Chat, upTo: string) {
  const at = await one<string>('select to_jsonb(date)#>>\'{}\' from chat_messages where id=$1', [c.id(upTo)]);
  const summary = c.codes.slice(0, c.codes.indexOf(upTo) + 1).join(' ');
  await q(`insert into app_wa_agent_conversations(session,chat_wid,client_id,memory) values($1,$2,$3,$4) on conflict(session,chat_wid) do update set memory=excluded.memory`,
    [LINE, c.wid, c.client, JSON.stringify({ asked: [], sent_projects: [], summary: { summary, facts: { budget: '900,000' }, covered_until: at } })]);
}

describe('what a turn knows of a long chat', () => {
  it('a short chat is unchanged: every message word for word, no memory call', async () => {
    const c = await chat();
    const calls: MemoryCall[] = [];
    for (let i = 0; i < 4; i++) {
      const seen = await turn(c, honest(calls));
      expect(seen).toMatchObject({ history: c.codes.slice(0, -1), memory: [], gap: false, hidden: [] });
    }
    expect(calls).toEqual([]);
    expect(logs).toEqual([]);
  });

  it('a long healthy chat never loses a message, reads 8 word for word as before, and still knows the first budget', async () => {
    const c = await chat();
    const calls: MemoryCall[] = [];
    let last: Seen | null = null;
    for (let i = 0; i < 20; i++) {
      last = await turn(c, honest(calls), i === 0 ? { text: 'my budget is 1,150,000' } : {});
      expect(last.hidden).toEqual([]);
      if (last.memory.length) expect(last.history).toHaveLength(8);
    }
    expect(c.codes).toHaveLength(40);
    expect(last!.facts.budget).toBe('1,150,000');
    // Each message is folded once.
    expect(calls.flatMap((x) => x.fold)).toEqual([...new Set(calls.flatMap((x) => x.fold))]);
    expect(logs).toEqual([]);
  });

  it('a save that fails every time costs no message: the next turns read everything the summary lacks, and it is logged by reason only', async () => {
    const c = await chat();
    for (let i = 0; i < 6; i++) await turn(c, honest());
    const before = await saved(c);
    logs = [];
    for (let i = 0; i < 6; i++) {
      const seen = await turn(c, async () => { throw new Error('secret words of m1 +966500000001'); });
      expect(seen.hidden).toEqual([]);
    }
    expect(await saved(c)).toEqual(before);
    expect(events('failed')).toHaveLength(6);
    expect(events('failed')[0]).toMatchObject({ reason: 'error', saved: 0, calls: 1, job: expect.any(String) });
    expect(JSON.stringify(logs)).not.toMatch(/secret|9665/);
    // And it recovers by itself.
    await turn(c, honest());
    const seen = await turn(c, honest());
    expect(seen.hidden).toEqual([]);
    expect(seen.history).toHaveLength(8);
  });

  it('an unreadable answer is tried once more with half the messages, then given up visibly', async () => {
    const c = await chat();
    await fill(c, 20);
    const sizes: number[] = [];
    const good = honest();
    await turn(c, async (s, u) => { sizes.push(JSON.parse(u).messages_to_fold.length); return sizes.length === 1 ? '{"summary":"cut of' : good(s, u); });
    expect(sizes).toEqual([15, 8, 7]);
    expect(events('retry')).toEqual([expect.objectContaining({ reason: 'bad_json', piece: 15 })]);
    expect((await turn(c, async () => '{}')).hidden).toEqual([]);
    expect(events('failed')).toEqual([expect.objectContaining({ reason: 'empty_summary' })]);
  });

  it('an old stuck memory under 40 messages: the next turn reads the whole backlog and the summary is current again', async () => {
    const c = await chat();
    await fill(c, 30);
    await oldMemory(c, 'm10');
    const calls: MemoryCall[] = [];
    const first = await turn(c, honest(calls));
    expect(first.hidden).toEqual([]);
    expect(first.history).toEqual(c.codes.slice(9, 31)); // m10 shares the marker's time, so it is read again rather than trusted
    const second = await turn(c, honest(calls));
    expect(second.hidden).toEqual([]);
    expect(second.history).toHaveLength(8);
    expect(second.facts.budget).toBe('900,000');
    expect(logs).toEqual([]);
  });

  it('an old stuck memory with 160 messages after it: said in the log, caught up in order over a few turns, nothing skipped', async () => {
    const c = await chat();
    await fill(c, 170);
    await oldMemory(c, 'm10');
    const calls: MemoryCall[] = [];
    const first = await turn(c, honest(calls));
    expect(first.history).toHaveLength(40);
    expect(first.gap).toBe(true);
    expect(first.hidden.length).toBeGreaterThan(0);
    expect(events('history_cut')).toEqual([expect.objectContaining({ older_hidden: true })]);
    expect(events('backlog_left')).toHaveLength(1);
    expect(calls).toHaveLength(2); // bounded work per turn
    let turns = 1;
    let seen = first;
    while (seen.hidden.length) { seen = await turn(c, honest(calls)); turns += 1; if (turns > 6) break; }
    expect(turns).toBe(4);
    seen = await turn(c, honest(calls));
    expect(seen).toMatchObject({ hidden: [], gap: false });
    expect(seen.history).toHaveLength(8);
    const folded = calls.flatMap((x) => x.fold);
    expect(folded).toEqual(c.codes.slice(9, 9 + folded.length)); // oldest first, each once, no hole
  });

  it('a long chat that never had a summary is folded from its first message', async () => {
    const c = await chat();
    await fill(c, 70);
    const calls: MemoryCall[] = [];
    await turn(c, honest(calls));
    expect(calls[0]!.fold[0]).toBe('m1');
    await turn(c, honest(calls));
    expect((await turn(c, honest(calls))).hidden).toEqual([]);
  });

  it('the largest summary the code can write is one the database accepts, and the trim is logged by count', async () => {
    const c = await chat();
    await fill(c, 60);
    const many = Array.from({ length: 40 }, (_, i) => `${i} ${'"س😀\\\u0000'.repeat(60)}`);
    await turn(c, async () => JSON.stringify({ summary: 'س"'.repeat(3000), facts: { budget: many[0], wishes: many, projects_discussed: many, prices_quoted: many, visit_requests: many, open_questions: many, promises: many, do_not: many } }));
    expect(await saved(c)).not.toBeNull();
    expect(events('failed')).toEqual([]);
    expect(events('facts_trimmed')[0]).toEqual({ event: 'facts_trimmed', job: expect.any(String), entries: expect.any(Number) });
  });

  it('messages sharing one second and messages that arrive late are never taken as read', async () => {
    const c = await chat();
    const same = new Date(START).toISOString();
    await fill(c, 15, { at: same });
    const ids: string[] = [];
    await turn(c, honest());
    for (let i = 0; i < 2; i++) { const seen = await turn(c, honest()); expect(seen.hidden).toEqual([]); ids.push(...seen.memory); }
    // A phone that was offline: this message is older than everything, and arrives now.
    const late = await c.add('in', { at: new Date(START - 3_600_000).toISOString() });
    expect((await turn(c, honest())).history).toContain(late);
    expect((await turn(c, honest())).memory).toContain(late);
  });
});

describe('two turns of one chat at the same time', () => {
  it('keeps the newer summary when it was saved while this run was writing', async () => {
    const c = await chat();
    for (let i = 0; i < 6; i++) await turn(c, honest());
    logs = [];
    let nested = false;
    // The older turn's memory model is slow: the next message is answered and summarised meanwhile.
    await turn(c, honest([], async () => { if (!nested) { nested = true; await c.add('out', { at: new Date().toISOString() }); await turn(c, honest()); } }));
    expect(events('newer_summary_kept')).toHaveLength(1);
    expect(events('failed')).toEqual([]);
    const seen = await turn(c, honest());
    expect(seen.hidden).toEqual([]);
  });

  /** The older run's save is held until a whole newer turn has saved: the one gap a check before the save cannot close. */
  const lateSave = (c: Chat, newer: () => Promise<unknown>): SupabaseClient => {
    let done = false;
    return new Proxy(svc, { get(target, key) {
      if (key !== 'rpc') return Reflect.get(target, key);
      return async (name: string, args: Record<string, unknown>) => {
        if (name === 'app_wa_agent_memory_save' && !done) { done = true; await newer(); }
        return svc.rpc(name, args);
      };
    } });
  };
  it('an older save that lands after a newer one loses nothing: the next turn sees every message and the next save catches up', async () => {
    const c = await chat();
    for (let i = 0; i < 6; i++) await turn(c, honest());
    let newest: string[] = [];
    await turn(c, honest(), { client: lateSave(c, async () => { await turn(c, honest()); newest = codesIn((await saved(c))!.summary); }) });
    // The older summary did land over the newer one, with its own older marker.
    const now = codesIn((await saved(c))!.summary);
    expect(now.length).toBeLessThan(newest.length);
    const next = await turn(c, honest());
    expect(next.hidden).toEqual([]);
    expect(next.history.length).toBeGreaterThan(8);
    expect(codesIn((await saved(c))!.summary).length).toBeGreaterThan(newest.length);
    const after = await turn(c, honest());
    expect(after).toMatchObject({ hidden: [], gap: false });
    expect(after.history).toHaveLength(8);
  });
  it('the same with more than 40 messages behind: what the context cannot show is said, and folded', async () => {
    const c = await chat();
    await fill(c, 170);
    await oldMemory(c, 'm10');
    await turn(c, honest(), { client: lateSave(c, () => turn(c, honest())) });
    logs = [];
    const next = await turn(c, honest());
    expect(next.hidden.length).toBeGreaterThan(0);
    expect(next.gap).toBe(true);
    expect(events('history_cut')).toHaveLength(1);
    let seen = next;
    for (let i = 0; i < 6 && seen.hidden.length; i++) seen = await turn(c, honest());
    seen = await turn(c, honest());
    expect(seen).toMatchObject({ hidden: [], gap: false });
    expect(seen.history).toHaveLength(8);
  });
});

describe('the update after the send', () => {
  it('keeps the job saveable after the reply went out and a newer message came, within its time, and gives up quietly without any', async () => {
    const c = await chat();
    await fill(c, 12);
    const works: Array<(budgetMs?: number) => Promise<unknown>> = [];
    const code = await c.add('in', { at: new Date().toISOString() });
    await call('app_wa_agent_enqueue', { p_session: LINE, p_message: c.id(code) });
    const job = await claim(c);
    const agent: Generate = async () => ({ content: [{ type: 'text', text: 'Noted, thank you.' }] });
    const calls: MemoryCall[] = [];
    expect(await runClaimedAgent(svc, job, agent, honest(calls), (work) => works.push(work))).toMatchObject({ committed: true });
    expect(calls).toEqual([]); // the reply does not wait for it
    expect(works).toHaveLength(1);
    const delivery = await call<{ id: string; token: string }>('app_wa_agent_delivery_claim', {});
    await call('app_wa_agent_delivery_finish', { p_id: delivery.id, p_token: delivery.token, p_provider: 'sent-1', p_uncertain: false });
    const next = await c.add('in', { at: new Date().toISOString() });
    await call('app_wa_agent_enqueue', { p_session: LINE, p_message: c.id(next) });
    await works[0]!(5_000);
    expect(events('failed')).toEqual([expect.objectContaining({ reason: 'no_time', calls: 0 })]);
    expect(await saved(c)).toBeNull();
    await works[0]!();
    expect(codesIn((await saved(c))!.summary)).toEqual(c.codes.slice(0, 7));
    expect(await one('select status from app_wa_agent_outbox where id=$1', [delivery.id])).toBe('sent');
  });
});

describe('the direct read of the chat', () => {
  it('gives exactly the messages app_private.wa_agent_context gives', async () => {
    const { readChatMessages } = await import('./memoryRun.js');
    const c = await chat();
    const at = (s: number) => new Date(START + s * 1000).toISOString();
    const rows: Array<[kind: string, flow: string, body: string | null, transcript: string | null, caption: string | null, source: string | null, at: string]> = [
      ['text', 'in', 'ابي شقة 👋', null, null, null, at(1)], ['text', 'out', 'كم ميزانيتك؟', null, null, 'ai', at(2)], ['text', 'out', 'معك زميل', null, null, null, at(2)],
      ['text', 'out', 'from a flow', null, null, 'flow', at(2)], ['audio', 'in', '', 'الوحدة يو صفر 2 1 4', null, null, at(3)], ['audio', 'in', 'body is ignored', '', null, null, at(4)],
      ['audio', 'out', '', 'staff voice', null, null, at(5)], ['image', 'in', '', null, 'look at this', null, at(6)], ['image', 'in', null, null, null, null, at(7)],
      ['document', 'in', 'file text', null, 'caption', null, at(8)], ['video', 'in', '', 'spoken', 'caption', null, at(9)], ['video', 'out', null, null, 'ours', 'ai', at(10)],
      ['sticker', 'in', null, null, null, null, at(11)], ['reaction', 'in', '👍', null, null, null, at(12)], ['revoked', 'in', 'x', null, null, null, at(13)], ['notification', 'in', 'x', null, null, null, at(14)],
      ['call_log', 'in', 'x', null, null, null, at(15)], ['protocol', 'in', 'x', null, null, null, at(16)], ['text', 'in', '😀'.repeat(4100), null, null, null, at(17)], ['text', 'in', '  ', null, null, null, at(18)], ['text', 'out', 'the confirmation of a stop', null, null, 'opt_out', at(19)],
      ['text', 'in', 'a "quoted" \\ line\nbreak', null, null, null, '2026-12-08T10:00:00.123456Z'],
    ];
    const record = await one<string>(`select id from records where data->>'wid'=$1`, [c.wid]);
    let job = { id: '', token: '' };
    for (const [i, [kind, flow, body, transcript, caption, source, date]] of rows.entries()) {
      for (const [line, wid] of i === 0 ? [[LINE, c.wid], ['app_second', c.wid], [LINE, '966599999999@c.us']] : [[LINE, c.wid]])
        await q('insert into chat_messages(id,device_id,chat_wid,conversation_record_id,flow,kind,body,transcript,media_caption,date,created_at,send_source) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)',
          [`${line}-${wid}-${i}`, line, wid, record, flow, kind, body, transcript, caption, date, at(100 - i), source]);
      // Claimed on the first message: a person's message later in the list would pause the assistant.
      if (i === 0) { await call('app_wa_agent_enqueue', { p_session: LINE, p_message: `${LINE}-${c.wid}-0` }); job = await claim(c); }
    }
    const context = contextFromSnapshot(await call<AgentContext>('app_wa_agent_context', { p_job: job.id, p_token: job.token }));
    expect(context.messages).toHaveLength(17);
    // The line confirming a stop is the assistant's side, never a colleague's.
    expect(context.messages.find((m) => m.text === 'the confirmation of a stop')?.role).toBe('agent');
    expect(await readChatMessages(svc, { session: LINE, chat_wid: c.wid }, null, 100)).toEqual(context.messages);
    expect(context.messages.find((m) => m.voice)?.text).toContain('U-0214');
    // From a time on: the same list, shorter.
    expect(await readChatMessages(svc, { session: LINE, chat_wid: c.wid }, context.messages[9]!.at, 100)).toEqual(context.messages.slice(9));
  });
});

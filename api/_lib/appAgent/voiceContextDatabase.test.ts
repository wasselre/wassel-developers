/**
 * Migration 20261209380000_wa_agent_context_voice on the assistant's test database: a customer's
 * transcribed voice note reaches the turn marked voice: true; typed text and staff messages do not.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import type { PGlite } from '@electric-sql/pglite';
// @ts-expect-error A plain script helper, shared with no build.
import { bootAssistantDatabase, uuid } from '../../../scripts/lib/assistant-database.mjs';

let db: PGlite;
const q = async <T = Record<string, unknown>>(sql: string, args: unknown[] = []) => (await db.query<T>(sql, args)).rows;
const model = async (name: string) => (await q<{ id: string }>('select id from models where name=$1', [name]))[0].id;
const CHAT = '966500000888@c.us';
const SESSION = 'app_voice';
const CLIENT = uuid(810);

beforeAll(async () => {
  db = await bootAssistantDatabase('./');
  await db.exec(`
    ALTER TABLE public.chat_messages ADD COLUMN IF NOT EXISTS reference text, ADD COLUMN IF NOT EXISTS media_file_id text;
    CREATE TABLE IF NOT EXISTS public.chat_message_projects (message_wid text PRIMARY KEY, chat_wid text NOT NULL, project_id uuid NOT NULL, created_at timestamptz NOT NULL DEFAULT now());
    CREATE TABLE IF NOT EXISTS public.client_project_interest (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), client_id uuid NOT NULL, project_id uuid NOT NULL,
      source text NOT NULL, score integer, chat_wid text, suggestion_id uuid, detected_at timestamptz NOT NULL DEFAULT now(),
      portal_done_at timestamptz, portal_result jsonb, officer_done_at timestamptz, officer_result jsonb);`);
  for (const suffix of ['_wa_agent_memory.sql', '_wa_agent_staff_sends.sql', '_wa_agent_context_voice.sql']) {
    const name = readdirSync('./supabase/migrations/').find((n) => n.endsWith(suffix))!;
    await db.exec(readFileSync('./supabase/migrations/' + name, 'utf8'));
  }
  await q('insert into records(id,model_id,data) values($1,$2,$3)', [CLIENT, await model('clients'), JSON.stringify({ name: 'Synthetic client' })]);
  await q(`insert into app_wa_agent_conversations(session,chat_wid,client_id,memory) values($1,$2,$3,'{"asked":[],"sent_projects":[]}')`, [SESSION, CHAT, CLIENT]);
  const msg = (id: string, flow: string, kind: string, body: string, transcript: string | null, minutes: number) =>
    q(`insert into chat_messages(id,device_id,chat_wid,flow,kind,body,transcript,date) values($1,$2,$3,$4,$5,$6,$7,now()-interval '1 hour'+($8||' minutes')::interval)`,
      [id, SESSION, CHAT, flow, kind, body, transcript, String(minutes)]);
  await msg('T1', 'in', 'text', 'ابي شقة', null, 0);
  await msg('O1', 'out', 'text', 'كم ميزانيتك؟', null, 1);
  await msg('V1', 'in', 'audio', '', 'ميزانيتي مليون واربعة وتسعين الف', 2);
  await msg('V2', 'in', 'audio', '', null, 3);
}, 120_000);
afterAll(async () => { await db?.close(); });

describe('voice notes in the turn context', () => {
  it('marks a transcribed customer voice note, and nothing else', async () => {
    const job = (await q<{ id: string; token: string }>(
      `insert into app_wa_agent_jobs(session,chat_wid,status,token,lease_until) values($1,$2,'running',gen_random_uuid(),now()+interval '5 minutes') returning id,token`, [SESSION, CHAT]))[0];
    const ctx = (await q<{ c: { messages: Array<{ id: string; text: string; voice: boolean | null }> } }>('select app_private.wa_agent_context($1,$2) c', [job.id, job.token]))[0].c;
    const by = (id: string) => ctx.messages.find((m) => m.id === id);
    expect(by('V1')).toMatchObject({ text: 'ميزانيتي مليون واربعة وتسعين الف', voice: true });
    expect(by('T1')?.voice ?? null).toBeNull();
    expect(by('O1')?.voice ?? null).toBeNull();
    // An unread voice note stays unread media for a person, not a transcript.
    expect(by('V2')).toMatchObject({ text: '[MEDIA_UNTRANSCRIBED]' });
    expect(by('V2')?.voice ?? null).toBeNull();
  });
});

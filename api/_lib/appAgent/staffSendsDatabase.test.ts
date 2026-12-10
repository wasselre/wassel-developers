/**
 * Migration 20261209373000_wa_agent_staff_sends on the assistant's test database: the turn context
 * carries the projects and files a person already sent in this chat (never the assistant's own), and
 * the client's project interest in approved projects.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import type { PGlite } from '@electric-sql/pglite';
// @ts-expect-error A plain script helper, shared with no build.
import { bootAssistantDatabase, uuid } from '../../../scripts/lib/assistant-database.mjs';

let db: PGlite;
const q = async <T = Record<string, unknown>>(sql: string, args: unknown[] = []) => (await db.query<T>(sql, args)).rows;
const model = async (name: string) => (await q<{ id: string }>('select id from models where name=$1', [name]))[0].id;
const CHAT = '966500000777@c.us';
const SESSION = 'app_staff';
const [A, B, HIDDEN, CLIENT] = [uuid(700), uuid(701), uuid(702), uuid(703)];

type Ctx = {
  sent_projects: string[];
  staff_sent: { projects: Array<{ project_id: string; project: string; times: number; photos: number; documents: number; videos: number }>; media: { images: number; documents: number; videos: number; location_links: number } };
  client_interest: Array<{ project_id: string; project: string; source: string; score: number }>;
  memory: unknown;
};

const context = async (chat = CHAT) => {
  const job = (await q<{ id: string; token: string }>(
    `insert into app_wa_agent_jobs(session,chat_wid,status,token,lease_until) values($1,$2,'running',gen_random_uuid(),now()+interval '5 minutes') returning id,token`, [SESSION, chat]))[0];
  const ctx = (await q<{ c: Ctx }>('select app_private.wa_agent_context($1,$2) c', [job.id, job.token]))[0].c;
  await q(`update app_wa_agent_jobs set status='done' where id=$1`, [job.id]);
  return ctx;
};

beforeAll(async () => {
  db = await bootAssistantDatabase('./');
  // The link and interest tables, and two chat_messages columns, come from the foundation migrations outside this chain.
  await db.exec(`
    ALTER TABLE public.chat_messages ADD COLUMN IF NOT EXISTS reference text, ADD COLUMN IF NOT EXISTS media_file_id text;
    CREATE TABLE IF NOT EXISTS public.chat_message_projects (message_wid text PRIMARY KEY, chat_wid text NOT NULL, project_id uuid NOT NULL, created_at timestamptz NOT NULL DEFAULT now());
    CREATE TABLE IF NOT EXISTS public.client_project_interest (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), client_id uuid NOT NULL, project_id uuid NOT NULL,
      source text NOT NULL CHECK (source IN ('link_score','ai_outcome','interest_score')), score integer, chat_wid text, suggestion_id uuid,
      detected_at timestamptz NOT NULL DEFAULT now(), portal_done_at timestamptz, portal_result jsonb, officer_done_at timestamptz, officer_result jsonb);`);
  for (const suffix of ['_wa_agent_memory.sql', '_wa_agent_staff_sends.sql']) {
    const name = readdirSync('./supabase/migrations/').find((n) => n.endsWith(suffix))!;
    await db.exec(readFileSync('./supabase/migrations/' + name, 'utf8'));
  }
  const projects = await model('all_projects');
  await q('insert into records(id,model_id,data) values($1,$4,$5),($2,$4,$6),($3,$4,$7)', [A, B, HIDDEN, projects,
    JSON.stringify({ project_name: 'Staff Sent A' }), JSON.stringify({ project_name: 'Agent Sent B' }), JSON.stringify({ project_name: 'Not Approved' })]);
  await q('insert into app_wa_agent_projects(project_id,enabled) values($1,true),($2,true),($3,false)', [A, B, HIDDEN]);
  await q('insert into records(id,model_id,data) values($1,$2,$3)', [CLIENT, await model('clients'), JSON.stringify({ name: 'Synthetic client' })]);
  await q(`insert into app_wa_agent_conversations(session,chat_wid,client_id,memory) values($1,$2,$3,'{"asked":[],"sent_projects":[]}')`, [SESSION, CHAT, CLIENT]);
  const msg = (id: string, kind: string, body: string, minutes: number, source: string | null, reference: string | null = null) =>
    q(`insert into chat_messages(id,device_id,chat_wid,flow,kind,body,date,send_source,reference) values($1,$2,$3,'out',$4,$5,now()-interval '2 hours'+($6||' minutes')::interval,$7,$8)`,
      [id, SESSION, CHAT, kind, body, String(minutes), source, reference]);
  // A person sends project A's card, then 2 photos and a PDF; later a map link.
  await msg('S1', 'text', 'مشروع A', 0, 'composer');
  await msg('S2', 'image', '', 1, 'media_batch');
  await msg('S3', 'image', '', 1, 'media_batch');
  await msg('S4', 'document', '', 2, null);
  await msg('S5', 'text', 'الموقع https://maps.app.goo.gl/xyz', 40, 'composer');
  // The assistant sends project B's card and a photo: not staff.
  await msg('AI1', 'text', 'مشروع B', 60, 'ai');
  await msg('AI2', 'image', '', 61, 'ai');
  await q(`insert into chat_message_projects(message_wid,chat_wid,project_id,created_at) values('S1',$1,$2,now()),('AI1',$1,$3,now())`, [CHAT, A, B]);
  // The WAHA serialised form of a staff card whose message row is not stored: still a staff send.
  await q(`insert into chat_message_projects(message_wid,chat_wid,project_id) values($1,$2,$3)`, [`true_${CHAT}_UNSTORED1`, CHAT, A]);
  // An incoming message linked to a project is not a send.
  await q(`insert into chat_message_projects(message_wid,chat_wid,project_id) values($1,$2,$3)`, [`false_${CHAT}_IN1`, CHAT, B]);
  await q(`insert into client_project_interest(client_id,project_id,source,score,chat_wid) values($1,$2,'interest_score',40,$4),($1,$2,'ai_outcome',70,$4),($1,$3,'interest_score',55,$4),($1,$5,'interest_score',90,$4)`,
    [CLIENT, A, B, CHAT, HIDDEN]);
}, 120_000);
afterAll(async () => { await db?.close(); });

describe('the turn sees what staff already sent', () => {
  it('lists the projects a person sent here, with the files sent alongside, and never the assistant\'s own', async () => {
    const ctx = await context();
    expect(ctx.staff_sent.projects).toHaveLength(1);
    expect(ctx.staff_sent.projects[0]).toMatchObject({ project_id: A, project: 'Staff Sent A', times: 2, photos: 2, documents: 1, videos: 0 });
    expect(ctx.staff_sent.media).toMatchObject({ images: 2, documents: 1, videos: 0, location_links: 1 });
    expect(ctx.sent_projects).toEqual([]);
    expect(ctx).toHaveProperty('memory'); // the earlier patch is still there
  });

  it('carries the client\'s interest in approved projects only, best score first, one row per project', async () => {
    const ctx = await context();
    expect(ctx.client_interest.map((i) => [i.project, i.score, i.source])).toEqual([['Staff Sent A', 70, 'ai_outcome'], ['Agent Sent B', 55, 'interest_score']]);
  });

  it('is empty for a chat nobody sent anything in', async () => {
    const other = '966500000778@c.us';
    await q(`insert into app_wa_agent_conversations(session,chat_wid,client_id) values($1,$2,$3)`, [SESSION, other, uuid(704)]).catch(async () => {
      await q('insert into records(id,model_id,data) values($1,$2,$3)', [uuid(704), await model('clients'), '{}']);
      await q(`insert into app_wa_agent_conversations(session,chat_wid,client_id) values($1,$2,$3)`, [SESSION, other, uuid(704)]);
    });
    const ctx = await context(other);
    expect(ctx.staff_sent).toEqual({ projects: [], media: { images: 0, documents: 0, videos: 0, location_links: 0, last_at: null } });
    expect(ctx.client_interest).toEqual([]);
  });
});

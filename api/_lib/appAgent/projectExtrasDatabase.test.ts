/**
 * Migration 20261209300000_wa_agent_project_extras on the assistant's test database: the catalog the
 * assistant reads carries each approved project's payment plans, buildings and approved message, and
 * the commit's in-place patch makes a staged project send the approved message's files too.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import type { PGlite } from '@electric-sql/pglite';
// @ts-expect-error A plain script helper, shared with no build.
import { bootAssistantDatabase, uuid } from '../../../scripts/lib/assistant-database.mjs';

let db: PGlite;
const q = async <T = Record<string, unknown>>(sql: string, args: unknown[] = []) => (await db.query<T>(sql, args)).rows;
const model = async (name: string) => (await q<{ id: string }>('select id from models where name=$1', [name]))[0].id;

beforeAll(async () => {
  db = await bootAssistantDatabase('./');
  // The three tables come from migrations outside the assistant's test chain: their columns as created there.
  await db.exec(`
    CREATE TABLE IF NOT EXISTS public.app_project_payment_plans (project_id uuid PRIMARY KEY, plans jsonb NOT NULL DEFAULT '[]', updated_at timestamptz DEFAULT now(), updated_by uuid);
    CREATE TABLE IF NOT EXISTS public.app_project_buildings (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), project_id uuid NOT NULL, name text NOT NULL, phase text, floors integer, handover_date date, sort integer NOT NULL DEFAULT 0, created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now());
    CREATE TABLE IF NOT EXISTS public.app_project_messages (project_id uuid PRIMARY KEY, body_ar text, body_en text, file_ids uuid[] NOT NULL DEFAULT '{}', source text, updated_at timestamptz DEFAULT now(), updated_by uuid);`);
  for (const suffix of ['_wa_agent_project_extras.sql', '_wa_agent_memory.sql', '_wa_agent_location_view.sql', '_wa_agent_media_plans.sql', '_wa_agent_catalog_real_fields.sql']) {
    const name = readdirSync('./supabase/migrations/').find((n) => n.endsWith(suffix))!;
    await db.exec(readFileSync('./supabase/migrations/' + name, 'utf8'));
  }
  const project = uuid(900);
  await q('insert into records(id,model_id,data) values($1,$2,$3)', [project, await model('all_projects'), JSON.stringify({ project_name: 'Synthetic Extras' })]);
  await q('insert into app_wa_agent_projects(project_id,enabled,knowledge) values($1,true,$2)', [project, JSON.stringify({ customer_asset_ids: [uuid(951)] })]);
  await q('insert into app_project_payment_plans(project_id,plans) values($1,$2)', [project, JSON.stringify([{ plan: 'Standard', down: 10, before_handover: 40, on_handover: 50, after_handover: 0, schedule: '10% on signing' }])]);
  await q(`insert into app_project_buildings(project_id,name,phase,floors,handover_date,sort) values($1,'B','Phase 2',12,'2028-06-30',2),($1,'A','Phase 1',8,'2027-12-31',1)`, [project]);
  await q(`insert into app_project_messages(project_id,body_ar,body_en,file_ids) values($1,'رسالة المشروع المعتمدة','Approved message',$2)`, [project, `{${uuid(951)},${uuid(952)}}`]);
}, 120_000);
afterAll(async () => { await db?.close(); });

describe('the assistant reads the project features', () => {
  it('puts payment plans, buildings in order and the approved message in the catalog', async () => {
    const cat = (await q<{ c: { projects: Array<Record<string, unknown>> } }>('select app_private.wa_agent_catalog() c'))[0].c;
    const p = cat.projects.find((x) => x.id === uuid(900))!;
    expect(p.payment_plans).toEqual([{ plan: 'Standard', down: 10, before_handover: 40, on_handover: 50, after_handover: 0, schedule: '10% on signing' }]);
    expect((p.buildings as Array<{ name: string; handover_date: string }>).map((b) => [b.name, b.handover_date])).toEqual([['A', '2027-12-31'], ['B', '2028-06-30']]);
    expect(p.approved_message).toEqual({ body_ar: 'رسالة المشروع المعتمدة', body_en: 'Approved message', file_count: 2 });
  });

  it('adds each project map link and each unit view and facing', async () => {
    const [a, b, c] = [uuid(910), uuid(911), uuid(912)];
    await q('insert into records(id,model_id,data) values($1,$2,$3),($4,$2,$5),($6,$2,$7)', [a, await model('all_projects'), JSON.stringify({ project_name: 'Coords', latitude: 24.7136, longitude: '46.6753' }),
      b, JSON.stringify({ project_name: 'Saved link', project_location: 'https://maps.app.goo.gl/abc', latitude: 1, longitude: 1 }), c, JSON.stringify({ project_name: 'None' })]);
    await q('insert into app_wa_agent_projects(project_id,enabled) values($1,true),($2,true),($3,true)', [a, b, c]);
    await q('insert into records(id,model_id,data) values($1,$2,$3)', [uuid(913), await model('units'), JSON.stringify({ project_id: a, unit_code: 'V1', unit_status: 'available', floor: '2', view: 'حديقة', facade: 'شمالي' })]);
    const cat = (await q<{ c: { projects: Array<Record<string, unknown>>; units: Array<Record<string, unknown>> } }>('select app_private.wa_agent_catalog() c'))[0].c;
    const link = (id: string) => cat.projects.find((x) => x.id === id)!.location_link;
    expect(link(a)).toBe('https://www.google.com/maps?q=24.7136,46.6753');
    expect(link(b)).toBe('https://maps.app.goo.gl/abc');
    expect(link(c)).toBeNull();
    expect(cat.units.find((u) => u.code === 'V1')).toMatchObject({ view: 'حديقة', facing: 'شمالي', floor: '2' });
    const def = (await q<{ d: string }>(`select pg_get_functiondef('app_private.wa_agent_catalog()'::regprocedure) d`))[0].d;
    expect(def).toContain("'payment_plans'"); // the earlier extras are still there
  });

  it('accepts message files and unit plans at delivery, and nothing else', async () => {
    const pid = uuid(900);
    const cols = (await q<{ c: string }>("select column_name c from information_schema.columns where table_name='files'")).map((r) => r.c);
    const file = async (id: string, record: string | null) => {
      const v: Record<string, unknown> = { id, storage_bucket: 'wassel-files', storage_path: 'x/' + id, status: 'active', record_id: record, original_name: 'f', mime_type: 'image/png', kind: 'image', size_bytes: 10 };
      const keys = Object.keys(v).filter((k) => cols.includes(k));
      await q(`insert into files(${keys.join(',')}) values(${keys.map((_, i) => '$' + (i + 1)).join(',')})`, keys.map((k) => v[k]));
    };
    await file(uuid(952), null);           // only in the approved message
    await file(uuid(953), pid);            // a project file nobody approved
    await file(uuid(954), null);           // a unit's plan
    const unit = uuid(955);
    await q('insert into records(id,model_id,data) values($1,$2,$3)', [unit, await model('units'), JSON.stringify({ project_id: pid, unit_code: 'P1', unit_status: 'available', unit_plan: uuid(954) })]);
    const ver = (await q<{ v: string }>('select version::text v from records where id=$1', [unit]))[0].v;
    const ok = async (p: Record<string, unknown>) => (await q<{ ok: boolean }>('select app_private.wa_agent_media_ok($1) ok', [JSON.stringify(p)]))[0].ok;
    expect(await ok({ kind: 'media', project_id: pid, file_id: uuid(952) })).toBe(true);
    expect(await ok({ kind: 'media', project_id: pid, file_id: uuid(953) })).toBe(false);
    expect(await ok({ kind: 'media', source: 'unit_plan', project_id: pid, unit_id: unit, file_id: uuid(954), revisions: { [unit]: ver } })).toBe(true);
    expect(await ok({ kind: 'media', source: 'unit_plan', project_id: pid, unit_id: unit, file_id: uuid(952), revisions: { [unit]: ver } })).toBe(false);
    expect(await ok({ kind: 'media', source: 'unit_plan', project_id: pid, unit_id: unit, file_id: uuid(954), revisions: { [unit]: '0' } })).toBe(false);
    const def = async (sig: string) => (await q<{ d: string }>(`select pg_get_functiondef('${sig}'::regprocedure) d`))[0].d;
    expect(await def('app_private.wa_agent_delivery_claim()')).toContain('wa_agent_media_ok(a)');
    expect(await def('app_private.wa_agent_delivery_ready(uuid,uuid)')).toContain('wa_agent_media_ok(o.payload)');
    const commit = await def('app_private.wa_agent_commit(uuid,uuid,jsonb)');
    expect(commit).toContain("'unit_plan','project_photos','question'");
    expect(commit).toContain('app_project_messages'); // the 9 Dec asset loop is still there
    const cat = (await q<{ c: { units: Array<Record<string, unknown>> } }>('select app_private.wa_agent_catalog() c'))[0].c;
    expect(cat.units.find((u) => u.code === 'P1')).toMatchObject({ has_plan: true });
  });

  it('sends a project own photos (never plans) and lists video and brochure links', async () => {
    await q('ALTER TABLE files ADD COLUMN IF NOT EXISTS primary_category text');
    const pid = uuid(920);
    const ins = (id: string, mime: string, cat: string | null) => q("insert into files(id,storage_bucket,storage_path,status,mime_type,primary_category) values($1,'wassel-files',$4,'active',$2,$3)", [id, mime, cat, 'p/' + id]);
    await ins(uuid(921), 'image/jpeg', 'hero_image'); await ins(uuid(922), 'image/webp', 'raw_photo'); await ins(uuid(923), 'image/jpeg', 'unit_plan'); await ins(uuid(924), 'application/pdf', null);
    await q('insert into records(id,model_id,data) values($1,$2,$3)', [pid, await model('all_projects'), JSON.stringify({ project_name: 'Media', main_image: uuid(921),
      project_images: [uuid(922), uuid(923), uuid(924), uuid(921), 'https://x.example/a.jpg'], project_videos: ['https://www.youtube.com/watch?v=abc', 'not-a-link'], brochure_link: 'https://example.com/b.pdf' })]);
    await q('insert into app_wa_agent_projects(project_id,enabled) values($1,true)', [pid]);
    const photos = (await q<{ p: string[] }>('select app_private.wa_agent_project_photos($1) p', [pid]))[0].p;
    expect(photos).toEqual([uuid(921), uuid(922)]);
    const cat = (await q<{ c: { projects: Array<Record<string, unknown>> } }>('select app_private.wa_agent_catalog() c'))[0].c;
    expect(cat.projects.find((x) => x.id === pid)!.media).toEqual({ photo_count: 2, video_links: ['https://www.youtube.com/watch?v=abc'], brochure_link: 'https://example.com/b.pdf' });
    const ok = async (file: string) => (await q<{ ok: boolean }>('select app_private.wa_agent_media_ok($1) ok', [JSON.stringify({ kind: 'media', source: 'project_photos', project_id: pid, file_id: file })]))[0].ok;
    expect(await ok(uuid(922))).toBe(true);
    expect(await ok(uuid(923))).toBe(false);
    const commit = (await q<{ d: string }>(`select pg_get_functiondef('app_private.wa_agent_commit(uuid,uuid,jsonb)'::regprocedure) d`))[0].d;
    expect(commit).toContain("ELSIF a->>'kind'='project_photos'");
  });

  it('keeps a project without extras readable', async () => {
    const other = uuid(901);
    await q('insert into records(id,model_id,data) values($1,$2,$3)', [other, await model('all_projects'), JSON.stringify({ project_name: 'Plain' })]);
    await q('insert into app_wa_agent_projects(project_id,enabled) values($1,true)', [other]);
    const cat = (await q<{ c: { projects: Array<Record<string, unknown>> } }>('select app_private.wa_agent_catalog() c'))[0].c;
    const p = cat.projects.find((x) => x.id === other)!;
    expect(p.payment_plans).toEqual([]);
    expect(p.buildings).toEqual([]);
    expect(p.approved_message).toBeNull();
  });

  it('patches only the commit asset loop, keeping earlier fixes', async () => {
    const def = (await q<{ d: string }>(`select pg_get_functiondef('app_private.wa_agent_commit(uuid,uuid,jsonb)'::regprocedure) d`))[0].d;
    expect(def).toContain('public.app_project_messages pm, unnest(pm.file_ids)');
    expect(def).toContain('app_whatsapp_opt_outs'); // the 7 Dec opt-out fix is still there
  });

  it('lists the manager files first, then the approved message files, without duplicates', async () => {
    const pid = uuid(900);
    const rows = await q<{ f: string }>(`SELECT q.f FROM (SELECT z.f, min(z.o) AS o FROM (SELECT x AS f, 0 AS o FROM jsonb_array_elements_text(coalesce((SELECT knowledge->'customer_asset_ids' FROM public.app_wa_agent_projects WHERE project_id=$1),'[]')) x UNION ALL SELECT y::text, 1 FROM public.app_project_messages pm, unnest(pm.file_ids) y WHERE pm.project_id=$1) z GROUP BY z.f ORDER BY min(z.o), z.f LIMIT 6) q`, [pid]);
    expect(rows.map((r) => r.f)).toEqual([uuid(951), uuid(952)]);
  });

  it('reads the chat memory in the turn context and saves it only for the finished job', async () => {
    const def = (await q<{ d: string }>(`select pg_get_functiondef('app_private.wa_agent_context(uuid,uuid)'::regprocedure) d`))[0].d;
    expect(def).toContain("'memory',c.memory->'summary'");
    expect(def).toContain("'media',CASE WHEN"); // the 7 Dec media-kind patch is still there
    const client = uuid(950);
    await q('insert into records(id,model_id,data) values($1,$2,$3)', [client, await model('clients'), '{}']);
    await q(`insert into app_wa_agent_conversations(session,chat_wid,client_id) values('app_sales','memchat@c.us',$1)`, [client]);
    const job = (await q<{ id: string; token: string }>(`insert into app_wa_agent_jobs(session,chat_wid,status,token) values('app_sales','memchat@c.us','done',gen_random_uuid()) returning id, token`))[0];
    const mem = { summary: 'Wants a 3-bedroom flat', facts: { budget: 'مليون' }, covered_until: '2026-12-09T10:00:00Z' };
    expect((await q<{ ok: boolean }>('select app_private.wa_agent_memory_save($1,$2,$3) ok', [job.id, uuid(999), JSON.stringify(mem)]))[0].ok).toBe(false);
    expect((await q<{ ok: boolean }>('select app_private.wa_agent_memory_save($1,$2,$3) ok', [job.id, job.token, JSON.stringify(mem)]))[0].ok).toBe(true);
    const row = (await q<{ m: Record<string, unknown>; v: number }>(`select memory m, version v from app_wa_agent_conversations where chat_wid='memchat@c.us'`))[0];
    expect(row.m.summary).toEqual(mem);
    expect(row.m.sent_projects).toEqual([]);
    expect(row.v).toBe(1);
    await expect(q('select app_private.wa_agent_memory_save($1,$2,$3)', [job.id, job.token, JSON.stringify({ summary: '' })])).rejects.toThrow(/Invalid chat memory/);
  });
});

describe('catalogue reads real project fields (v2, Stage 3 real-data test, 9 Dec)', () => {
  it('gives place, readiness, handover and the record plan when the manager filled nothing', async () => {
    const id = uuid(970);
    await q('insert into records(id,model_id,data) values($1,$2,$3)', [id, await model('all_projects'), JSON.stringify({
      project_name: 'Synthetic Real Fields', city_name: 'الرياض', preferred_neighborhoods: 'النرجس', construction_status: 'تحت-التطوير', handover_date: '2027-06-30',
      down_payment_percent: 10, during_construction_percent: 40, on_handover_percent: 50, payment_plan_summary: '10% عند التوقيع',
      location: { city: 'not-an-id', district: null } })]);
    await q('insert into app_wa_agent_projects(project_id,enabled,knowledge) values($1,true,$2)', [id, '{}']);
    const [{ c }] = await q<{ c: { projects: Array<Record<string, unknown>> } }>('select app_private.wa_agent_catalog() c');
    const p = c.projects.find((x) => x.id === id)!;
    expect(p).toMatchObject({ city: 'الرياض', district: 'النرجس', readiness: 'تحت الإنشاء', handover: '2027-06-30' });
    expect(p.payment_plans).toEqual([expect.objectContaining({ down: 10, before_handover: 40, on_handover: 50, after_handover: 0 })]);
  });
  it('keeps the manager knowledge first, and gives no plan when the percentages do not add up', async () => {
    const id = uuid(971);
    await q('insert into records(id,model_id,data) values($1,$2,$3)', [id, await model('all_projects'), JSON.stringify({ project_name: 'Synthetic Bad Plan', city_name: 'جدة', down_payment_percent: 10, on_handover_percent: 50 })]);
    await q('insert into app_wa_agent_projects(project_id,enabled,knowledge) values($1,true,$2)', [id, JSON.stringify({ city: 'الدمام' })]);
    const [{ c }] = await q<{ c: { projects: Array<Record<string, unknown>> } }>('select app_private.wa_agent_catalog() c');
    const p = c.projects.find((x) => x.id === id)!;
    expect(p.city).toBe('الدمام');
    expect(p.payment_plans).toEqual([]);
  });
});

describe('record plans and readiness from the sales status (v2, 9 Dec)', () => {
  it('reads the project plan list, and project_status when construction_status is empty', async () => {
    const id = uuid(972);
    await q('insert into records(id,model_id,data) values($1,$2,$3)', [id, await model('all_projects'), JSON.stringify({
      project_name: 'Synthetic Plan List', project_status: 'available',
      payment_plan_schedule: [{ plan: 'نموذج 1', down: 20, during_construction: 75, on_handover: 5, post_handover: 0, schedule: '20% عند التعاقد' }, { plan: 'خطأ', down: 10, during_construction: 10, on_handover: 10 }],
      down_payment_percent: 10, during_construction_percent: 40, on_handover_percent: 50 })]);
    await q('insert into app_wa_agent_projects(project_id,enabled,knowledge) values($1,true,$2)', [id, '{}']);
    const [{ c }] = await q<{ c: { projects: Array<Record<string, unknown>> } }>('select app_private.wa_agent_catalog() c');
    const p = c.projects.find((x) => x.id === id)!;
    expect(p.readiness).toBe('جاهز');
    expect(p.payment_plans).toEqual([expect.objectContaining({ plan: 'نموذج 1', down: 20, before_handover: 75, on_handover: 5, after_handover: 0 })]);
  });
});

// People linked to a client (20261216125000): two people, or a person and the assistant, at the same moment, and the speed
// with many chats, on a throwaway Postgres of this computer. GitHub's checks have one connection and don't run this.
//   CLIENT_PEOPLE_POSTGRES=postgres://postgres@127.0.0.1:55002/postgres node scripts/test-client-people-two-connections.mjs
// CHAIN names another folder holding supabase/migrations. Synthetic data only.
import assert from 'node:assert/strict';
import { emptyLocalPostgres } from './lib/local-postgres.mjs';
import { allMigrationsDatabase } from './lib/all-migrations-database.mjs';

if (!process.env.CLIENT_PEOPLE_POSTGRES) { console.error('Name a throwaway Postgres: CLIENT_PEOPLE_POSTGRES'); process.exit(2); }
const db = await emptyLocalPostgres(process.env.CLIENT_PEOPLE_POSTGRES);
// What an earlier run left on this throwaway server.
for (const role of ['supabase_auth_admin', 'supabase_storage_admin', 'supabase_admin', 'authenticator', 'dashboard_user']) await db.exec(`DROP ROLE IF EXISTS ${role}`);
if (process.env.CHAIN) process.chdir(process.env.CHAIN);
await allMigrationsDatabase(db);
const q = async (sql, args = []) => (await db.query(sql, args)).rows;
const scalar = async (sql, args = []) => Object.values((await q(sql, args))[0] ?? { v: null })[0];
const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const U = { owner: uuid(1), manager: uuid(2), nora: uuid(5) };
await db.exec('SET session_replication_role = replica');
for (const [who, id] of Object.entries(U)) {
  await q('insert into auth.users(id,email) values($1,$2)', [id, `${who}@example.test`]);
  await q('insert into users(id,name_ar,name_en,email,auth_uid,is_active,profile_id) values($1,$2,$2,$3,$1,true,(select id from profiles limit 1)) on conflict (id) do nothing', [id, who, `${who}@example.test`]);
}
await db.exec('SET session_replication_role = origin');
await q('insert into app_system_owners(user_id) values($1) on conflict do nothing', [U.owner]);
const SALES = await scalar(`select id from app_workspaces where kind='sales'`);
const MODEL = Object.fromEntries((await q('select name, id from models')).map((m) => [m.name, m.id]));
const on = async (c, user, sql, args) => { await c.exec(`RESET ROLE; SELECT set_config('test.auth_uid','${user}',false); SET ROLE authenticated;`); try { return Object.values((await c.query(sql, args)).rows[0])[0]; } finally { await c.exec(`RESET ROLE; SELECT set_config('test.auth_uid','',false)`); } };
for (const [who, key] of [['manager', 'manager'], ['nora', 'agent']]) {
  await on(db, U.owner, 'select public.app_access_save($1,$2,$3)', [SALES, 'member_save', JSON.stringify({ user_id: U[who], role_ids: [await scalar('select id from app_workspace_roles where workspace_id=$1 and key=$2', [SALES, key])] })]);
}
const SESSION = 'app_shared';
const one = db.another(), two = db.another(), ROUNDS = Number(process.env.ROUNDS || 20);
let seq = 0;
const phone = () => `9665${String(13500000 + (seq += 1))}`;
const newClient = async () => {
  const id = uuid(5000 + (seq += 1)), number = phone();
  await on(db, U.manager, 'select public.record_save($1,$2,$3,$4,$5)', [MODEL.clients, id, JSON.stringify({ client_name: `Client ${seq}`, phone_number: `+${number}`, creation_source: 'manual', initial_action: 'none', client_owner: U.nora }), null, null]);
  return id;
};
const link = (c, user, client, number, id, version = null, relationship = 'wife') => on(c, user, 'select public.app_client_person_save($1,$2,$3,$4)', [client, id, JSON.stringify({ name: 'Synthetic', phone: `+${number}`, relationship }), version]);
const both = async (a, b) => {
  const run = (f) => f().then((v) => ({ ok: true, v }), (e) => ({ ok: false, code: e.code, m: e.message }));
  const first = (seq += 1) % 2 === 0, x = run(first ? a : b); await new Promise((r) => setTimeout(r, seq % 3 * 4)); const y = run(first ? b : a);
  const [r1, r2] = await Promise.all([x, y]); const out = first ? [r1, r2] : [r2, r1];
  for (const o of out) if (!o.ok) assert.notEqual(o.code, '40P01', `deadlock: ${o.m}`);
  return out;
};
const test = async (label, body) => { try { const note = await body(); console.log('ok', label, note ?? ''); } catch (e) { console.error('FAIL', label, e.message); process.exitCode = 1; } };

await test('two people add the same number at once: one link, the other is told', async () => {
  for (let i = 0; i < ROUNDS; i += 1) {
    const c = await newClient(), n = phone();
    const out = await both(() => link(one, U.nora, c, n, uuid(700000 + (seq += 1))), () => link(two, U.manager, c, n, uuid(700000 + (seq += 1))));
    assert.equal(out.filter((o) => o.ok).length, 1); assert.match(out.find((o) => !o.ok).m, /already linked/);
    assert.equal(await scalar('select count(*)::int from app_client_people where client_id=$1', [c]), 1);
  }
});
await test('two people change the same person at once: the second is told it changed', async () => {
  for (let i = 0; i < ROUNDS; i += 1) {
    const c = await newClient(), n = phone(), id = uuid(700000 + (seq += 1));
    await link(db, U.nora, c, n, id);
    const out = await both(() => link(one, U.nora, c, n, id, 1, 'friend'), () => link(two, U.manager, c, n, id, 1, 'other'));
    assert.equal(out.filter((o) => o.ok).length, 1); assert.match(out.find((o) => !o.ok).m, /version_mismatch/);
  }
});
await test('the link and the relative\'s first message at once: a client of their own or none, never two, never a stuck pair', async () => {
  const tally = {};
  for (let i = 0; i < ROUNDS; i += 1) {
    const c = await newClient(), n = phone();
    const out = await both(() => link(one, U.nora, c, n, uuid(700000 + (seq += 1))),
      () => two.query('select app_private.line_intake($1,$2,$3,$4) as v', [`whatsapp:synthetic-${seq += 1}`, 'whatsapp', JSON.stringify({ phone: n, at: new Date().toISOString() }), SESSION]));
    assert.ok(out.every((o) => o.ok), out.map((o) => o.m).join());
    const made = await scalar(`select count(*)::int from records where model_id=$1 and public.ksa_phone_canon(data->>'phone_number')=$2`, [MODEL.clients, n]);
    assert.ok(made <= 1); tally[made] = (tally[made] ?? 0) + 1;
  }
  return JSON.stringify(tally);
});
await test('the link while the assistant hands that chat over: no stuck pair', async () => {
  for (let i = 0; i < ROUNDS; i += 1) {
    const c = await newClient(), n = phone(), wid = `${n}@c.us`;
    await q(`insert into app_wa_agent_conversations(session,chat_wid,client_id,last_inbound,status) values($1,$2,$3,now(),'active')`, [SESSION, wid, c]);
    const handOver = async () => {
      await two.exec('BEGIN');
      try {
        await two.query('select pg_advisory_xact_lock(hashtextextended($1,0))', [`app-wa-agent:${SESSION}:${wid}`]);
        await two.query(`update app_wa_agent_conversations set status='human', version=version+1 where chat_wid=$1`, [wid]);
        await new Promise((r) => setTimeout(r, 15));
        await two.query('select app_private.wa_agent_handover($1,$2,$3,$4)', [c, `synthetic:${seq += 1}`, 'reply_cap', 'Synthetic']);
        await two.exec('COMMIT');
      } catch (e) { await two.exec('ROLLBACK'); throw e; }
    };
    const out = await both(() => link(one, U.nora, c, n, uuid(700000 + (seq += 1))), handOver);
    assert.ok(out.every((o) => o.ok), out.map((o) => `${o.code} ${o.m}`).join());
    assert.notEqual(await scalar('select status from app_wa_agent_conversations where chat_wid=$1', [wid]), 'active');
  }
});

// ---------------------------------------------------------------- the speed: 12,000 clients, each with a chat
const SIZE = Number(process.env.SIZE || 12000);
// What the webhook keeps per line; every third linked person also writes to another department.
const onLines = (...lines) => JSON.stringify({ device_id: lines[0], lines, line_meta: Object.fromEntries(lines.map((l) => [l, { last_message_preview: 'x'.repeat(120), unread_count: 1 }])) });
const ON_SALES = onLines(SESSION), MIXED = onLines(SESSION, 'app_tenants');
await db.exec('SET session_replication_role = replica');
await q(`insert into records(id,model_id,data) select md5('c'||i)::uuid, $1, jsonb_build_object('client_name','Client '||i,'phone_number','+9665'||(20000000+i),'client_owner', case when i % 40 = 0 then $2::text else $3::text end) from generate_series(1,$4::int) i`, [MODEL.clients, U.nora, U.manager, SIZE]);
await q(`insert into records(id,model_id,data) select md5('h'||i)::uuid, $1, jsonb_build_object('wid','9665'||(20000000+i)||'@c.us','phone','+9665'||(20000000+i),'client_link',md5('c'||i)::uuid,'last_message_preview',repeat('x',120)) || $3::jsonb from generate_series(1,$2::int) i`, [MODEL.chats, SIZE, ON_SALES]);
await q(`insert into records(id,model_id,data) select md5('r'||i)::uuid, $1, jsonb_build_object('wid','9665'||(40000000+i)||'@c.us','phone','+9665'||(40000000+i)) || case when i % 3 = 0 then $3::jsonb else $2::jsonb end from generate_series(1,500) i`, [MODEL.chats, ON_SALES, MIXED]);
// Fifty chats hide the number and their record knows it.
await q(`insert into records(id,model_id,data) select md5('l'||i)::uuid, $1, jsonb_build_object('wid','7'||(40000000+i)||'@lid','phone','+9665'||(40000000+i)) || $2::jsonb from generate_series(1,50) i`, [MODEL.chats, ON_SALES]);
await q(`insert into chat_messages(id,chat_wid,conversation_record_id,device_id,flow,kind,body,date) select 'm'||i||'-'||k, '9665'||(20000000+i)||'@c.us', md5('h'||i)::uuid, $1, 'in','text','Synthetic', now() from generate_series(1,$2::int) i, generate_series(1,3) k`, [SESSION, SIZE]);
await q(`insert into chat_messages(id,chat_wid,conversation_record_id,device_id,flow,kind,body,date) select 'p'||i||'-'||k, '9665'||(40000000+i)||'@c.us', md5('r'||i)::uuid, case when k = 3 and i % 3 = 0 then 'app_tenants' else $1 end, 'in','text','Synthetic', now() from generate_series(1,500) i, generate_series(1,3) k`, [SESSION]);
await q(`insert into app_whatsapp_connections(session_name, expected_phone, purpose, label_ar, label_en, pairing_enabled, paired_phone, inbound_enabled) values ($1,'+966' || '500000098','sales','مشترك','Shared',true,'+966' || '500000098',true)`, [SESSION]);
await db.exec('SET session_replication_role = origin; ANALYZE');
const READS = { 'the list of chats': `select id, data from records where model_id='${MODEL.chats}'`, 'one chat\'s messages': `select * from chat_messages where chat_wid='9665' || '20000040@c.us'`, 'a linked person\'s messages': `select * from chat_messages where chat_wid='9665' || '40000120@c.us'`, 'one client': `select id from records where id=md5('c40')::uuid` };
const POLICIES = ['app_linked_person_chat_read ON public.records', 'app_linked_person_messages_read ON public.chat_messages'];
const time = async (user, sql) => {
  await db.exec(`SELECT set_config('test.auth_uid','${user}',false); SET ROLE authenticated`);
  const ms = []; let rows = 0;
  try { for (let i = 0; i < 6; i += 1) { const t = performance.now(); rows = (await db.query(sql)).rows.length; ms.push(performance.now() - t); } } finally { await db.exec(`RESET ROLE; SELECT set_config('test.auth_uid','',false)`); }
  return { ms: ms.slice(1).sort((a, b) => a - b)[2], rows };
};
const table = [];
for (const links of [0, 500]) {
  if (links) await q(`insert into app_client_people(client_id,name,phone,relationship) select md5('c'||i)::uuid,'Synthetic','9665'||(40000000+i),'wife' from generate_series(1,500) i`);
  await db.exec('ANALYZE app_client_people');
  for (const [who, user] of [['salesperson', U.nora], ['manager', U.manager]]) for (const [what, sql] of Object.entries(READS)) {
    const after = await time(user, sql);
    await db.exec('BEGIN'); for (const p of POLICIES) await db.exec(`DROP POLICY ${p}`);
    const before = await time(user, sql); await db.exec('ROLLBACK');
    table.push({ links, who, read: what, rows: `${before.rows} → ${after.rows}`, 'before ms': before.ms.toFixed(1), 'after ms': after.ms.toFixed(1) });
  }
  for (const [label, expr] of [['a number nobody is linked to', `'9665'||(20000000+i)`], ['a linked number', `'9665'||(40000000+(i-1)%500+1)`]]) {
    const t = performance.now(); await q(`select count(*) filter (where app_private.linked_person_only(${expr})) from generate_series(1,2000) i`);
    table.push({ links, who: '', read: `linked_person_only, ${label}`, rows: '', 'before ms': '', 'after ms': ((performance.now() - t) / 2000).toFixed(3) });
  }
  // Saving a link holds the sales lock the whole time.
  const saving = []; for (let i = 0; i < 21; i += 1) { const c = await scalar("select md5('c'||$1::int)::uuid", [(i + 1) * 40]), t = performance.now(); await link(db, U.nora, c, phone(), uuid(700000 + (seq += 1))); saving.push(performance.now() - t); }
  table.push({ links, who: 'salesperson', read: 'saving a link (middle, longest)', rows: '', 'before ms': '', 'after ms': `${saving.sort((a, b) => a - b)[10].toFixed(1)}, ${saving[20].toFixed(1)}` });
  const saveChats = async () => { const t = performance.now(); await q(`update records set data = data || '{"unread_count":1}' where id in (select md5('h'||i)::uuid from generate_series(1,300) i)`); return (performance.now() - t) / 300; };
  await saveChats(); const withIt = await saveChats(); await db.exec('ALTER TABLE records DISABLE TRIGGER aa_app_linked_person_apart'); const without = await saveChats(); await db.exec('ALTER TABLE records ENABLE TRIGGER aa_app_linked_person_apart');
  table.push({ links, who: '', read: 'saving one chat', rows: '', 'before ms': without.toFixed(3), 'after ms': withIt.toFixed(3) });
}
console.table(table);
if (process.env.PLANS) for (const sql of [READS['one chat\'s messages'], READS['the list of chats']]) { await db.exec(`SELECT set_config('test.auth_uid','${U.nora}',false); SET ROLE authenticated`); console.log((await q(`explain (analyze, costs off) ${sql}`)).map((r) => r['QUERY PLAN'].slice(0, 170)).join('\n')); await db.exec('RESET ROLE'); }
const plan = async (sql) => (await q(`explain (analyze, costs off) ${sql}`)).map((r) => '  ' + r['QUERY PLAN']).join('\n');
console.log(await plan(`select exists (select 1 from app_client_people p where p.phone = public.ksa_phone_canon('9665' || '40000007') and p.removed_at is null)
  and not exists (select 1 from records c where c.model_id = (select m.id from models m where m.name='clients') and public.ksa_phone_canon(c.data->>'phone_number') = public.ksa_phone_canon('9665' || '40000007'))`));
for (const c of [one, two, db]) await c.close();
process.exit(process.exitCode ?? 0);

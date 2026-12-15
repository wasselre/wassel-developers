// Local PGlite checks for the assistant's half of "people linked to a client" (<number>_assistant_linked_people.sql), on
// every migration of the repository (lib/all-migrations-database.mjs). Sales' half (<number>_client_people.sql) has its own
// checks in test-client-people-database.mjs; here: what a relative's chat and the client's own chats do to each other.
// Synthetic data only; no model is called and nothing is sent. Run with: node scripts/test-assistant-linked-people-database.mjs
import assert from 'node:assert/strict';
import { allMigrationsDatabase } from './lib/all-migrations-database.mjs';

const db = await allMigrationsDatabase();
const q = async (sql, args = []) => (await db.query(sql, args)).rows;
const scalar = async (sql, args = []) => Object.values((await q(sql, args))[0] ?? { v: null })[0];
const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const U = { owner: uuid(1), nora: uuid(5), omar: uuid(6) };
const reset = () => db.exec(`RESET ROLE; SELECT set_config('test.auth_uid','',false)`);
const as = async (user, run) => { await db.exec(`SET ROLE authenticated; SELECT set_config('test.auth_uid','${user}',false)`); try { return await run(); } finally { await reset(); } };
const quietly = async (sql, args) => { await db.exec('SET session_replication_role = replica'); try { await q(sql, args); } finally { await db.exec('SET session_replication_role = origin'); } };
for (const [who, id] of Object.entries(U)) {
  await q('insert into auth.users(id,email) values($1,$2)', [id, `${who}@example.test`]);
  await quietly('insert into users(id,name_ar,name_en,email,auth_uid,is_active,profile_id) values($1,$2,$2,$3,$1,true,(select id from profiles limit 1)) on conflict (id) do nothing', [id, who, `${who}@example.test`]);
}
await q('insert into app_system_owners(user_id) values($1) on conflict do nothing', [U.owner]);
const SALES = await scalar(`select id from app_workspaces where kind='sales'`);
const MODEL = Object.fromEntries((await q('select name, id from models')).map((m) => [m.name, m.id]));
const agentRole = await scalar(`select id from app_workspace_roles where workspace_id=$1 and key='agent'`, [SALES]);
for (const who of [U.nora, U.omar]) await as(U.owner, () => scalar('select public.app_access_save($1,$2,$3)', [SALES, 'member_save', JSON.stringify({ user_id: who, role_ids: [agentRole] })]));
const LINE = 'app_shared';
await q(`insert into app_whatsapp_connections(session_name, expected_phone, purpose, pairing_enabled, paired_phone, inbound_enabled) values ($1,'+12025550100','sales',true,'+12025550100',true)`, [LINE]);
await q(`update app_wa_agent_policy set runtime_enabled=true, config = config || '{"mode":"on","schedule_mode":"always","max_turns":40}'`);
const PROJECT = uuid(3200);
await quietly(`insert into records(id,model_id,data) values($1,$2,'{"project_name":"Synthetic Heights"}')`, [PROJECT, MODEL.all_projects]);
await q('insert into app_wa_agent_projects(project_id,enabled) values($1,true) on conflict (project_id) do update set enabled=true', [PROJECT]);

let seq = 0;
const phone = () => `1202555${String((seq += 1)).padStart(4, '0')}`;
const wid = (number) => `${number}@c.us`;
const client = async () => { const id = crypto.randomUUID(), number = phone(); await quietly('insert into records(id,model_id,data) values($1,$2,$3)', [id, MODEL.clients, JSON.stringify({ client_name: `Client ${seq}`, phone_number: `+${number}`, client_owner: U.nora })]); return { id, number }; };
/** A chat the assistant already works in, for this client. `id` is the chat's id when it isn't the number. */
const chat = async (number, owner, { id = wid(number), status = 'active', memory = {} } = {}) => {
  const record = crypto.randomUUID();
  await q('insert into records(id,model_id,data) values($1,$2,$3)', [record, MODEL.chats, JSON.stringify({ wid: id, phone: `+${number}`, client_link: owner })]);
  await q(`insert into app_wa_agent_conversations(session,chat_wid,client_id,last_inbound,status,memory) values($1,$2,$3,now()-interval '1 hour',$4,$5)`, [LINE, id, owner, status, JSON.stringify(memory)]);
  return { id, record };
};
const link = (of, number) => as(U.nora, () => scalar('select public.app_client_person_save($1,$2,$3,null)', [of, crypto.randomUUID(), JSON.stringify({ name: 'Synthetic relative', phone: `+${number}`, relationship: 'wife' })]));
const block = (id) => scalar('select app_private.wa_agent_block($1,$2)', [LINE, id]);
const covers = async (id) => (await q('select app_private.wa_client_chats($1) as wid', [id])).map((r) => r.wid).sort();
const followup = (of) => scalar('select (app_private.wa_agent_followup_chat($1,null)).chat_wid', [of]);
const incoming = async (c, text = 'Synthetic') => {
  const id = `m-${(seq += 1)}`;
  await q(`insert into chat_messages(id,chat_wid,conversation_record_id,device_id,flow,kind,body,date) values($1,$2,$3,$4,'in','text',$5,now())`, [id, c.id, c.record, LINE, text]);
  return id;
};
const conversation = async (id) => (await q('select client_id, status, memory, turns from app_wa_agent_conversations where chat_wid=$1', [id]))[0];

let passed = 0, failed = 0;
const test = async (label, body) => { try { await body(); passed += 1; console.log('ok', label); } catch (e) { await reset(); failed += 1; console.error('FAIL', label, '\n', e.message, e.where ?? '', e.stack?.split('\n').find((l) => l.includes('linked-people'))); } };

await test('a relative\'s chat: the assistant is off, the client\'s own chat goes on, and follow-ups go to the client only', async () => {
  const c = await client(), wife = phone();
  const own = await chat(c.number, c.id), hers = await chat(wife, c.id);
  assert.equal(await block(hers.id), null, 'before the link it was the client\'s chat');
  assert.equal(await followup(c.id) !== null, true);
  await link(c.id, wife);
  assert.equal(await block(hers.id), 'linked_person');
  assert.equal(await block(own.id), null);
  await q(`update app_wa_agent_conversations set status='active', updated_at=now()+interval '1 minute' where chat_wid=$1`, [hers.id]);
  assert.equal(await block(hers.id), 'linked_person', 'also when somebody switches it on again');
  assert.equal(await followup(c.id), own.id, 'the last used chat was the relative\'s');
});

await test('a client known only through the relative\'s chat gets no follow-up anywhere', async () => {
  const c = await client(), wife = phone();
  await chat(wife, c.id);
  await link(c.id, wife);
  assert.equal(await followup(c.id), null);
});

await test('each one\'s stop is their own, in both directions, and so is the way back', async () => {
  const c = await client(), wife = phone();
  const own = await chat(c.number, c.id), hers = await chat(wife, c.id);
  assert.deepEqual(await covers(own.id), [own.id, hers.id].sort(), 'one client until now');
  await link(c.id, wife);
  assert.deepEqual(await covers(own.id), [own.id]);
  assert.deepEqual(await covers(hers.id), [hers.id]);
  await scalar('select public.app_wa_opt_out_file($1,$2,$3,now(),$4)', [hers.id, hers.record, 'stop-1', 'stop']);
  assert.deepEqual((await q('select chat_wid from app_whatsapp_opt_outs where chat_wid = any($1)', [[own.id, hers.id]])).map((r) => r.chat_wid), [hers.id]);
  assert.equal(await block(own.id), null, 'the client still gets answers');
  await q(`update app_wa_agent_conversations set status='stopped' where chat_wid=$1`, [hers.id]);
  assert.equal(await block(own.id), null, 'also when the relative\'s chat itself is marked stopped');
  await q('update app_whatsapp_opt_outs set opted_out_at=now()-interval \'1 minute\' where chat_wid=$1', [hers.id]);
  await scalar('select public.app_wa_opt_back_keyword($1,$2,now())', [hers.id, 'start-1']);
  assert.deepEqual((await q('select chat_wid from app_whatsapp_opt_backs where message_id=\'start-1\'')).map((r) => r.chat_wid), [hers.id]);
  await scalar('select public.app_wa_opt_out_file($1,$2,$3,now(),$4)', [own.id, own.record, 'stop-2', 'stop']);
  assert.deepEqual((await q('select chat_wid from app_whatsapp_opt_outs where chat_wid = any($1)', [[own.id, hers.id]])).map((r) => r.chat_wid), [own.id]);
  assert.equal(await block(own.id), 'opted_out');
});

await test('an id that hides the number: the conversation\'s record names it', async () => {
  const c = await client(), wife = phone();
  const hidden = await chat(wife, c.id, { id: `9${wife}77@lid` });
  await link(c.id, wife);
  assert.equal(await block(hidden.id), 'linked_person');
  const own = await chat(c.number, c.id);
  assert.deepEqual(await covers(own.id), [own.id]);
});

await test('a client profile of their own: the assistant starts fresh there, with nothing of the first client', async () => {
  const c = await client(), wife = phone();
  const hers = await chat(wife, c.id, { memory: { language: 'ar', summary: { summary: 'SECRET budget of the first client' } } });
  const job = await scalar(`insert into app_wa_agent_jobs(session,chat_wid,status,run_after) values($1,$2,'done',now()) returning id`, [LINE, hers.id]);
  await q(`insert into app_wa_agent_review(job_id,session,chat_wid,client_id,kind,payload,status,answer) values($1,$2,$3,$4,'question','{"question":"SECRET"}','answered','SECRET answer')`, [job, LINE, hers.id, c.id]);
  await link(c.id, wife);
  const refused = await incoming(hers);
  assert.equal((await scalar('select app_private.wa_agent_enqueue($1,$2)', [LINE, refused])).reason, 'client_required');
  const self = crypto.randomUUID();
  await quietly('insert into records(id,model_id,data) values($1,$2,$3)', [self, MODEL.clients, JSON.stringify({ client_name: 'Own profile', phone_number: `+${wife}`, client_owner: U.nora })]);
  await q(`update records set data = data || jsonb_build_object('client_link',$2::text) where id=$1`, [hers.record, self]);
  const queued = await scalar('select app_private.wa_agent_enqueue($1,$2)', [LINE, await incoming(hers)]);
  assert.equal(queued.queued, true, JSON.stringify(queued));
  assert.deepEqual(await conversation(hers.id), { client_id: self, status: 'active', memory: {}, turns: 0 });
  await q(`update app_wa_agent_jobs set run_after=now()-interval '1 second' where chat_wid=$1 and status='queued'`, [hers.id]);
  const claimed = await scalar('select app_private.wa_agent_claim()');
  const context = await scalar('select app_private.wa_agent_context($1,$2)', [claimed.id, claimed.token]);
  assert.equal(context.client_id, self);
  assert.equal(JSON.stringify(context).includes('SECRET'), false, 'nothing of the first client reaches the model');
});

await test('the link is removed: until that person writes again, their chat is still not the client\'s', async () => {
  const c = await client(), wife = phone();
  const own = await chat(c.number, c.id), hers = await chat(wife, c.id);
  const person = await link(c.id, wife);
  await q(`update app_wa_agent_conversations set updated_at=now()+interval '1 minute' where chat_wid=$1`, [hers.id]);
  await as(U.nora, () => q('select public.app_client_person_remove($1,$2)', [person.id, person.version]));
  assert.equal(await block(hers.id), 'linked_person');
  assert.equal(await followup(c.id), own.id, 'the client\'s reminder still has its chat');
  assert.deepEqual(await covers(hers.id), [hers.id]);
  assert.deepEqual(await covers(own.id), [own.id]);
  // Linked by mistake: somebody gives the chat back to the client.
  await q(`update records set data = data || jsonb_build_object('client_link',$2::text) where id=$1`, [hers.record, c.id]);
  assert.equal(await block(hers.id), 'paused', 'the client\'s again; a person switches the assistant on');
  assert.deepEqual(await covers(own.id), [own.id, hers.id].sort());
});

await test('the link is removed and the number is the client\'s second one: the chat is the client\'s again', async () => {
  const c = await client(), second = phone();
  const its = await chat(second, c.id);
  await quietly(`update records set data = data || jsonb_build_object('other_phone',$2::text) where id=$1`, [c.id, `+${second}`]);
  const person = await link(c.id, second);
  assert.equal(await block(its.id), 'linked_person');
  await as(U.nora, () => q('select public.app_client_person_remove($1,$2)', [person.id, person.version]));
  assert.equal(await block(its.id), 'paused');
});

await test('any other change of a chat\'s client is refused as before', async () => {
  const c = await client(), other = await client(), number = phone();
  const some = await chat(number, c.id);
  await q(`update records set data = data || jsonb_build_object('client_link',$2::text) where id=$1`, [some.record, other.id]);
  await assert.rejects(scalar('select app_private.wa_agent_enqueue($1,$2)', [LINE, await incoming(some)]), /identity changed/);
});

await test('the questions are closed to people, and the migration can run twice', async () => {
  for (const fn of ['wa_chat_phone(text)', 'wa_chat_linked_person(text)']) assert.equal(await scalar(`select has_function_privilege('authenticated','app_private.${fn}','execute')`), false, fn);
  const { readFileSync, readdirSync } = await import('node:fs');
  const file = readdirSync('supabase/migrations').find((n) => n.endsWith('_assistant_linked_people.sql'));
  const text = () => scalar(`select md5(string_agg(pg_get_functiondef(p.oid),'' order by p.oid::regprocedure::text)) from pg_proc p where p.proname in ('wa_agent_block','wa_agent_block_unstopped','wa_agent_followup_chat','wa_chat_client','wa_client_chats','wa_agent_enqueue')`);
  const before = await text();
  try { await db.exec(readFileSync(`supabase/migrations/${file}`, 'utf8')); } catch (e) { await db.exec('ROLLBACK'); throw e; }
  assert.equal(await text(), before);
});

await test('the undo of a stop in a relative\'s chat: whoever may open it through the client, for that chat only', async () => {
  const c = await client(), wife = phone(), own = await chat(c.number, c.id);
  const hers = { id: wid(wife), record: crypto.randomUUID() };
  await q('insert into records(id,model_id,data) values($1,$2,$3)', [hers.record, MODEL.chats, JSON.stringify({ wid: hers.id, phone: `+${wife}`, client_link: c.id, device_id: LINE })]);
  await link(c.id, wife);
  await quietly('update records set data=data-$2 where id=$1', [hers.record, 'client_link']);
  await q(`insert into app_whatsapp_opt_outs(chat_wid,chat_record_id,source,opted_out_at) values($1,$2,'keyword',now()-interval '1 hour'),($3,$4,'keyword',now()-interval '1 hour')`, [own.id, own.record, hers.id, hers.record]);
  const stopped = async () => (await q('select chat_wid from app_whatsapp_opt_outs where chat_wid = any($1) order by 1', [[own.id, hers.id]])).map((r) => r.chat_wid);
  assert.equal(await scalar('select app_private.wa_chat_client($1)', [hers.id]), null, 'a relative\'s chat belongs to no client');
  assert.deepEqual(await as(U.nora, () => scalar('select app_private.linked_chats_visible()')), [hers.id], 'the client\'s salesperson may open it');
  assert.deepEqual(await as(U.omar, () => scalar('select app_private.linked_chats_visible()')), [], 'another salesperson may not');
  await assert.rejects(as(U.omar, () => scalar('select app_private.wa_opt_back_person($1)', [hers.id])), (e) => e.code === '42501');
  assert.deepEqual(await stopped(), [own.id, hers.id].sort());
  assert.deepEqual(await as(U.nora, () => scalar('select public.app_wa_opt_back_staff($1)', [hers.id])), { back: true, chat_count: 1 });
  assert.deepEqual(await stopped(), [own.id], 'the client\'s own chat stays stopped');
});

console.log(`${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);

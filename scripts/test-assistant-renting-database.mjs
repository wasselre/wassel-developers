// Local PGlite checks for the renting hand-over saved with its enquiry (20261228500000_wa_agent_rent_after_save.sql), on
// every migration of the repository (lib/all-migrations-database.mjs): the save opens Property Management's enquiry after
// its own checks, the renting line still reaches the customer, and from then on the chat is Property Management's.
// Synthetic data only; no model is called and nothing is sent. Run with: node scripts/test-assistant-renting-database.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { allMigrationsDatabase } from './lib/all-migrations-database.mjs';

const db = await allMigrationsDatabase();
const q = async (sql, args = []) => (await db.query(sql, args)).rows;
const scalar = async (sql, args = []) => Object.values((await q(sql, args))[0] ?? { v: null })[0];
const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const OWNER = uuid(1), NORA = uuid(5);
const quietly = async (sql, args) => { await db.exec('SET session_replication_role = replica'); try { await q(sql, args); } finally { await db.exec('SET session_replication_role = origin'); } };
for (const [who, id] of [['owner', OWNER], ['nora', NORA]]) {
  await q('insert into auth.users(id,email) values($1,$2)', [id, `${who}@example.test`]);
  await quietly('insert into users(id,name_ar,name_en,email,auth_uid,is_active,profile_id) values($1,$2,$2,$3,$1,true,(select id from profiles limit 1)) on conflict (id) do nothing', [id, who, `${who}@example.test`]);
}
await q('insert into app_system_owners(user_id) values($1) on conflict do nothing', [OWNER]);
const MODEL = Object.fromEntries((await q('select name, id from models')).map((m) => [m.name, m.id]));
const LINE = 'app_shared';
await q(`insert into app_whatsapp_connections(session_name, expected_phone, purpose, pairing_enabled, paired_phone, inbound_enabled) values ($1,'+12025550100','sales',true,'+12025550100',true)`, [LINE]);
await q(`update app_wa_agent_policy set runtime_enabled=true, config = config || '{"mode":"on","schedule_mode":"always","max_turns":40}'`);
const PROJECT = uuid(3200);
await quietly(`insert into records(id,model_id,data) values($1,$2,'{"project_name":"Synthetic Heights"}')`, [PROJECT, MODEL.all_projects]);
await q('insert into app_wa_agent_projects(project_id,enabled) values($1,true) on conflict (project_id) do update set enabled=true', [PROJECT]);
assert.ok(await scalar('select app_private.pm_ws()'), 'this chain has the Property Management workspace');

const RENTING_LINE = 'شكراً لتواصلك. وصّلنا طلبك لفريق التأجير، وسيتواصل معك.';
let seq = 0;
const customer = async () => {
  const number = `1202555${String((seq += 1)).padStart(4, '0')}`, id = crypto.randomUUID(), chat = `${number}@c.us`, record = crypto.randomUUID();
  await quietly('insert into records(id,model_id,data) values($1,$2,$3)', [id, MODEL.clients, JSON.stringify({ client_name: `Client ${seq}`, phone_number: `+${number}`, client_owner: NORA })]);
  await q('insert into records(id,model_id,data) values($1,$2,$3)', [record, MODEL.chats, JSON.stringify({ wid: chat, phone: `+${number}`, client_link: id })]);
  return { id, chat, record, number };
};
const writes = async (c, text) => {
  const id = `m-${(seq += 1)}`;
  await q(`insert into chat_messages(id,chat_wid,conversation_record_id,device_id,flow,kind,body,date) values($1,$2,$3,$4,'in','text',$5,now())`, [id, c.chat, c.record, LINE, text]);
  return { id, queued: await scalar('select app_private.wa_agent_enqueue($1,$2)', [LINE, id]) };
};
const turn = async (c, text, action) => {
  const m = await writes(c, text);
  assert.equal(m.queued.queued, true, JSON.stringify(m.queued));
  await q(`update app_wa_agent_jobs set run_after=now()-interval '1 second' where chat_wid=$1 and status='queued'`, [c.chat]);
  const job = await scalar('select app_private.wa_agent_claim()');
  return scalar('select app_private.wa_agent_commit($1,$2,$3)', [job.id, job.token, JSON.stringify({ reply: RENTING_LINE, language: 'ar', answered_message_id: m.id, actions: [action] })]);
};
const rent = (words) => ({ kind: 'handoff', reason: 'not_buying', intent: 'rent', note: 'Wants to rent', customer_words: words });
const enquiries = (c) => q('select status, source, notes, client_id = $1 as theirs from app_pm_enquiries where client_id=$1 or phone=$2', [c.id, c.number]);
const salesTasks = (c) => scalar(`select count(*)::int from records where data->>'client_id'=$1 and data->>'assistant_handover'='true'`, [c.id]);
/** The claim, then the last check before sending (wa_agent_delivery_ready), as the server makes them. */
const delivered = async (c) => {
  await q(`update app_wa_agent_outbox set status='cancelled' where status='pending' and chat_wid<>$1`, [c.chat]);
  const d = await scalar('select app_private.wa_agent_delivery_claim()');
  if (!d) return null;
  const ready = await scalar('select app_private.wa_agent_delivery_ready($1,$2)', [d.id, d.token]);
  await q(`update app_wa_agent_outbox set status='sent' where id=$1`, [d.id]);
  return { ...(await q('select payload from app_wa_agent_outbox where id=$1', [d.id]))[0].payload, ready };
};

let passed = 0, failed = 0;
const test = async (label, body) => { try { await body(); passed += 1; console.log('ok', label); } catch (e) { failed += 1; console.error('FAIL', label, '\n', e.message, e.stack?.split('\n').find((l) => l.includes('renting-database'))); } };

await test('a renter: the turn is saved, one enquiry in Property Management, no Sales task, and the renting line goes out', async () => {
  const c = await customer();
  assert.equal((await turn(c, 'ابي استأجر شقة غرفتين', rent('ابي استأجر شقة غرفتين'))).committed, true);
  assert.deepEqual(await enquiries(c), [{ status: 'new', source: 'whatsapp', notes: '«ابي استأجر شقة غرفتين»', theirs: true }]);
  assert.equal(await salesTasks(c), 0);
  assert.equal(await scalar('select status from app_wa_agent_conversations where chat_wid=$1', [c.chat]), 'human');
  assert.equal(await scalar('select app_private.pm_property_contact($1,$2)', [c.id, c.chat]), true, 'now Property Management\'s contact');
  const line = await delivered(c);
  assert.equal(line?.text, RENTING_LINE, 'the renting line is delivered to the new contact');
  assert.equal(line?.handoff_ack, true);
  assert.equal(line?.rent_routed, true, 'marked as the routing turn\'s reply');
  assert.equal(line?.ready, true, 'and it passes the last check before sending too');
});

await test('after that turn the chat is Property Management\'s: the assistant is off, and the enquiry stays one', async () => {
  const c = await customer();
  await turn(c, 'ابي استأجر شقة', rent('ابي استأجر شقة'));
  await delivered(c);
  const again = await writes(c, 'ابي استأجر شقة ثلاث غرف بعد');
  assert.equal(again.queued.queued, false);
  assert.equal(await scalar('select app_private.wa_agent_block($1,$2)', [LINE, c.chat]), 'property_contact');
  assert.equal(await scalar(`select app_private.wa_agent_block($1,$2,now(),true,false)`, [LINE, c.chat]), 'property_contact', 'only a hand-over line passes');
  assert.equal((await enquiries(c)).length, 1);
});

await test('Property Management refuses: the turn is still saved, and the Sales hand-over stays with the reason', async () => {
  const c = await customer();
  const was = await scalar(`select pg_get_functiondef('app_private.inquiry_route(text,jsonb,uuid,text,text,uuid)'::regprocedure)`);
  await db.exec(`CREATE OR REPLACE FUNCTION app_private.inquiry_route(p_intent text, p_person jsonb, p_unit uuid, p_source text, p_note text, p_actor uuid) RETURNS jsonb LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'name_required: Write the person''s name'; END $$`);
  try { assert.equal((await turn(c, 'ابي استأجر شقة', rent('ابي استأجر شقة'))).committed, true); } finally { await db.exec(was); }
  assert.deepEqual(await enquiries(c), []);
  assert.equal(await salesTasks(c), 1, 'a person in Sales still answers');
  assert.match(await scalar(`select payload->>'note' from app_wa_agent_review where chat_wid=$1 and kind='handoff'`, [c.chat]), /renting enquiry not opened: name_required/);
});

await test('another non-buyer, or a buyer, is handed over as before', async () => {
  const c = await customer();
  assert.equal((await turn(c, 'ابي اقدم على وظيفة', { kind: 'handoff', reason: 'not_buying', note: 'A job seeker' })).committed, true);
  assert.deepEqual(await enquiries(c), []);
  assert.equal(await salesTasks(c), 1);
});

await test('a Sales hand-over reply that waited does not reach a client who has become Property Management\'s (review F4)', async () => {
  const c = await customer();
  // A hand-over for a buyer, whose reply waits (the line is down, say).
  assert.equal((await turn(c, 'ابي اكلم موظف', { kind: 'handoff', reason: 'person_ask', note: 'x', task: false })).committed, true);
  // Meanwhile Property Management takes the client on: an open renting enquiry, as its own screens make one.
  await scalar(`select app_private.inquiry_route('rent', jsonb_build_object('client_id',$1::text), null, 'phone', 'synthetic', null)`, [c.id]);
  assert.equal(await scalar('select app_private.pm_property_contact($1,$2)', [c.id, c.chat]), true);
  assert.equal(await delivered(c), null, 'the waiting Sales reply is not sent');
  assert.equal(await scalar(`select status from app_wa_agent_outbox where chat_wid=$1 order by created_at desc limit 1`, [c.chat]), 'cancelled');
});

await test('a turn that ends with the customer\'s stop opens no enquiry (review F2)', async () => {
  const c = await customer();
  const r = await turn(c, 'ابي استأجر شقة، ولا تراسلوني بعدها', { kind: 'handoff', reason: 'not_buying', intent: 'rent', note: 'x', customer_words: 'ابي استأجر شقة' });
  assert.equal(r.committed, true);
  // The stop comes as its own action in the same plan.
  const c2 = await customer();
  const m = await writes(c2, 'ابي استأجر شقة، وقف');
  await q(`update app_wa_agent_jobs set run_after=now()-interval '1 second' where chat_wid=$1 and status='queued'`, [c2.chat]);
  const job = await scalar('select app_private.wa_agent_claim()');
  await scalar('select app_private.wa_agent_commit($1,$2,$3)', [job.id, job.token, JSON.stringify({ reply: null, language: 'ar', answered_message_id: m.id, actions: [rent('ابي استأجر شقة'), { kind: 'stop', reason: 'customer_opt_out' }] })]);
  assert.deepEqual(await enquiries(c2), []);
});

await test('a block function whose Property Management check reads otherwise stops the migration; one without any check is left alone (review F3)', async () => {
  const sql = readFileSync('supabase/migrations/20261228500000_wa_agent_rent_after_save.sql', 'utf8');
  const loop = sql.slice(sql.indexOf('DO $$'), sql.indexOf('END $$;', sql.indexOf('DO $$')) + 'END $$;'.length);
  await db.exec('BEGIN');
  try {
    const unstopped = (body) => db.exec(`CREATE OR REPLACE FUNCTION app_private.wa_agent_block_unstopped(p_session text, p_chat text, p_at timestamptz DEFAULT now(), p_delivery boolean DEFAULT false, p_handoff boolean DEFAULT false) RETURNS text LANGUAGE plpgsql AS $f$ DECLARE c record; BEGIN ${body} RETURN NULL; END $f$`);
    await unstopped("IF app_private.pm_property_contact(c.client_id, p_chat) THEN RETURN 'property_contact'; END IF;");
    await db.exec('SAVEPOINT f3');
    await assert.rejects(db.exec(loop), /text not found/);
    await db.exec('ROLLBACK TO SAVEPOINT f3');
    await unstopped('');
    await db.exec(loop);
  } finally { await db.exec('ROLLBACK'); }
});

await test('the migration can run twice', async () => {
  const file = '20261228500000_wa_agent_rent_after_save.sql';
  const text = () => scalar(`select md5(string_agg(pg_get_functiondef(p.oid),'' order by p.oid::regprocedure::text)) from pg_proc p where p.proname in ('wa_agent_commit','wa_agent_block','wa_agent_block_unstopped')`);
  const before = await text();
  await db.exec(readFileSync(`supabase/migrations/${file}`, 'utf8'));
  assert.equal(await text(), before);
});

console.log(`${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);

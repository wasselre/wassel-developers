// Local PGlite checks for 20261216125000 (Saad, 13 Dec 2026): people linked to a client. On every migration of the
// repository (lib/all-migrations-database.mjs). First the privacy rules: a relative's chat is never the client's, the
// assistant is off there, and no reminder goes there. Then the paths a message and a call come in by, who may see and
// change, and what happens when the person becomes a buyer or the link is removed.
// Synthetic data only; nothing is sent. Run with: node scripts/test-client-people-database.mjs
import assert from 'node:assert/strict';

const RealDate = globalThis.Date;
let shift = 0;
globalThis.Date = class Date extends RealDate {
  constructor(...args) { if (args.length) super(...args); else super(RealDate.now() + shift); }
  static now() { return RealDate.now() + shift; }
};
const riyadh = (local) => new RealDate(`${local}:00+03:00`).toISOString();
const at = (local) => { shift = RealDate.parse(riyadh(local)) - RealDate.now(); };
at('2026-12-14T17:00');
const { allMigrationsDatabase } = await import('./lib/all-migrations-database.mjs');
const db = await allMigrationsDatabase();

const q = async (sql, args = []) => (await db.query(sql, args)).rows;
const scalar = async (sql, args = []) => Object.values((await q(sql, args))[0] ?? { v: null })[0];
const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const U = { owner: uuid(1), manager: uuid(2), ahmed: uuid(3), yusuf: uuid(4), nora: uuid(5), viewer: uuid(6), salma: uuid(7), outsider: uuid(8) };
const name = (id) => Object.entries(U).find(([, value]) => value === (Array.isArray(id) ? id[0] : id))?.[0] ?? null;
const reset = () => db.exec(`RESET ROLE; SELECT set_config('test.auth_uid','',false)`);
const as = async (user, run) => { await db.exec(`SET ROLE authenticated; SELECT set_config('test.auth_uid','${user}',false)`); try { return await run(); } finally { await reset(); } };
const service = async (run) => { await db.exec('SET ROLE service_role'); try { return await run(); } finally { await reset(); } };
const quietly = async (sql, args) => { await db.exec('SET session_replication_role = replica'); try { await q(sql, args); } finally { await db.exec('SET session_replication_role = origin'); } };
for (const [who, id] of Object.entries(U)) {
  await q('insert into auth.users(id,email) values($1,$2)', [id, `${who}@example.test`]);
  await quietly('insert into users(id,name_ar,name_en,email,auth_uid,is_active,profile_id) values($1,$2,$2,$3,$1,true,(select id from profiles limit 1)) on conflict (id) do nothing', [id, who, `${who}@example.test`]);
}
await q('insert into app_system_owners(user_id) values($1) on conflict do nothing', [U.owner]);
const SALES = await scalar(`select id from app_workspaces where kind='sales'`);
const MODEL = Object.fromEntries((await q('select name, id from models')).map((m) => [m.name, m.id]));
const role = (key) => scalar('select id from app_workspace_roles where workspace_id=$1 and key=$2', [SALES, key]);
const access = (action, payload) => as(U.owner, () => scalar('select public.app_access_save($1,$2,$3)', [SALES, action, JSON.stringify(payload)]));
await access('member_save', { user_id: U.manager, role_ids: [await role('manager')] });
await access('member_save', { user_id: U.ahmed, role_ids: [await role('customer_service')] });
for (const who of ['yusuf', 'nora', 'salma']) await access('member_save', { user_id: U[who], role_ids: [await role('agent')] });
await access('role_save', { name_en: 'Looks only', name_ar: 'Looks only', permissions: [{ key: 'clients.view', scope: 'all' }] });
await access('member_save', { user_id: U.viewer, role_ids: [await scalar(`select id from app_workspace_roles where workspace_id=$1 and name_en='Looks only'`, [SALES])] });
await q(`update app_workspaces set settings = jsonb_set(settings, '{capture}', jsonb_build_object('enabled', true, 'since', '2026-01-01T00:00:00Z'::text)) where id=$1`, [SALES]);
const SHARED = 'app_shared', LINE = 'app_line';
await q(`insert into app_whatsapp_connections(session_name, expected_phone, purpose, label_ar, label_en, pairing_enabled, paired_phone, inbound_enabled, owner_user_id) values
  ($1,'+966' || '500000098','sales','مشترك','Shared',true,'+966' || '500000098',true,null), ($2,'+966' || '500000099','sales','خط سلمى','Salma line',true,'+966' || '500000099',true,$3)`, [SHARED, LINE, U.salma]);
await q(`update app_wa_agent_policy set runtime_enabled=true, config = config || '{"mode":"on"}'`);

let seq = 0;
const phone = () => `9665${String(13000100 + (seq += 1))}`;
const clientOf = (number) => scalar('select app_private.lz_client_by_phone($1)', [number]);
const clients = () => scalar('select count(*)::int from records where model_id=$1', [MODEL.clients]);
const rec = async (id) => (await q('select data, version from records where id=$1', [id]))[0];
const newClient = async (owner, extra = {}) => {
  const id = uuid(5000 + (seq += 1)), number = phone();
  await as(U.manager, () => q('select public.record_save($1,$2,$3,$4,$5)', [MODEL.clients, id, JSON.stringify({ client_name: `Client ${seq}`, phone_number: `+${number}`, creation_source: 'manual', initial_action: 'none', client_owner: U[owner], ...extra }), null, null]));
  return { id, number };
};
const link = (user, client, number, { id = uuid(7000 + (seq += 1)), version = null, name: who = 'Synthetic wife', relationship = 'wife' } = {}) =>
  as(U[user], () => scalar('select public.app_client_person_save($1,$2,$3,$4)', [client, id, JSON.stringify({ name: who, phone: `+${number}`, relationship }), version]));
const people = (user, client) => as(U[user], () => scalar('select public.app_client_people($1)', [client]));
const whose = (user, number) => as(U[user], () => scalar('select public.app_linked_person($1)', [number]));
const unlink = (user, id, version) => as(U[user], () => q('select public.app_client_person_remove($1,$2)', [id, version]));

const chatRecord = (number) => uuid(90000000 + Number(number.slice(-6)));
const drain = async () => { for (let i = 0; i < 40; i += 1) { const r = await scalar('select app_private.capture_drain_one()'); assert.notEqual(r, 'failed', 'a queue item failed'); if (r === 'empty') return; } throw new Error('the queue did not empty'); };
/** What the webhook keeps on the chat's record for each of our numbers (api/_lib/chatIngest.ts): the newest text and the count too. */
const onRecord = async (chat, line, text) => {
  const d = (await rec(chat)).data, meta = d.line_meta ?? {};
  await q('update records set data = data || $2::jsonb where id=$1', [chat, JSON.stringify({ device_id: d.device_id ?? line, lines: [...new Set([...(d.lines ?? (d.device_id ? [d.device_id] : [])), line])],
    last_message_preview: text, unread_count: (d.unread_count ?? 0) + 1, line_meta: { ...meta, [line]: { last_message_preview: text, unread_count: (meta[line]?.unread_count ?? 0) + 1 } } })]);
};
/** A person writes. As in real use: the ad capture, the intake, the chat's link, the assistant's queue, then the capture queue. */
const write = async (number, { line = SHARED, ad = null, webhook = true, text = 'Synthetic' } = {}) => {
  seq += 1;
  const id = `false_${number}@c.us_M${seq}`, chat = chatRecord(number), wid = `${number}@c.us`;
  await q('insert into records(id,model_id,data) values($1,$2,$3) on conflict (id) do nothing', [chat, MODEL.chats, JSON.stringify({ wid, phone: `+${number}`, kind: 'user' })]);
  await q(`insert into chat_messages(id,chat_wid,conversation_record_id,device_id,flow,kind,body,from_phone,date,meta) values($1,$2,$3,$4,'in','text',$7,$5,now(),$6)`,
    [id, wid, chat, line, `+${number}`, JSON.stringify(ad ? { ad: { ad_id: ad, ad_title: 'Synthetic ad' } } : {}), text]);
  await onRecord(chat, line, text);
  let queued = null, captured = null;
  if (webhook) {
    await service(async () => {
      if (ad) await q('select public.mos_capture_ad_acquisition($1,$2,now(),$3)', [`+${number}`, '{}', 'Synthetic']);
      captured = await scalar('select public.app_sales_intake($1,$2,$3)', [`whatsapp:${id}`, ad ? 'whatsapp_ad' : 'whatsapp', JSON.stringify({ phone: number, at: new Date().toISOString() })]);
    });
    const to = captured ?? await scalar('select public.find_client_id_by_phone($1)', [`+${number}`]);
    if (to) await q(`update records set data = data || jsonb_build_object('client_link', $2::text) where id=$1`, [chat, to]);
    queued = await scalar('select app_private.wa_agent_enqueue($1,$2)', [line, id]);
  }
  await drain();
  return { id, chat, captured, queued };
};
const replyOf = async (number) => (await q('select * from app_response_obligations where customer_phone=$1 order by created_at desc limit 1', [number]))[0];
const PHONE_SYSTEM = await scalar(`insert into app_telephony_connections(provider,status,vault_credential_name,webhook_secret_name) values('hatif','live','synthetic_a','synthetic_b') returning id`);
await q(`insert into app_telephony_agents(connection_id,provider_user_id,provider_name,user_id,mapped_by) values($1,'agent-ahmed','ahmed',$2,'manual')`, [PHONE_SYSTEM, U.ahmed]);
/** A call, through the phone system's own import. */
const call = async (number, { status = 'completed' } = {}) => {
  const id = await scalar('select app_private.telephony_ingest_call($1,$2)', [PHONE_SYSTEM, JSON.stringify({ provider_call_id: `synthetic-${seq += 1}`, direction: 'inbound', status,
    call_time: new Date().toISOString(), customer_phone: `+${number}`, caller_number: `+${number}`, callee_number: '+966' + '110000000', ...(status === 'completed' ? { agent_provider_id: 'agent-ahmed', ai_summary: 'Synthetic' } : {}) })]);
  await drain();
  const [contact] = await q(`select * from app_contacts where source_table='call_logs' and source_id=$1`, [id]);
  const [task] = await q(`select id, data from records where model_id=$1 and data->'call_log_ids' ? $2`, [MODEL.followups, id]);
  return { id, contact, task, record: (await rec(id)).data, log: (await q('select contact_id from call_logs where id=$1', [id]))[0] };
};

let passed = 0;
const test = async (label, body) => { try { const note = await body(); passed += 1; console.log('ok', label, note ? `(${note})` : ''); } catch (e) { await reset(); console.error('FAIL', label); console.error(e.message, e.where ?? '', e.stack?.split('\n').find((l) => l.includes('test-client-people')) ?? ''); process.exitCode = 1; } };

await test('privacy: a relative writes, on all paths; no client is made, the chat stays without a client, and the assistant is not asked', async () => {
  for (const options of [{}, { webhook: false }, { ad: '120252392129360732' }, { ad: '120252392129360733', webhook: false }, { line: LINE }, { line: LINE, ad: '120252392129360734' }]) {
    const label = JSON.stringify(options);
    const c = await newClient('nora'), wife = phone();
    await link('nora', c.id, wife);
    const before = await clients();
    const { chat, captured, queued } = await write(wife, options);
    assert.equal(await clients(), before, `no new client ${label}`);
    assert.equal(captured, null);
    assert.equal((await rec(chat)).data.client_link ?? null, null, label);
    if (queued) assert.deepEqual(queued, { queued: false, reason: 'client_required' });
    assert.equal(await scalar('select count(*)::int from app_wa_agent_conversations where chat_wid=$1', [`${wife}@c.us`]), 0);
    const reply = await replyOf(wife);
    assert.equal(reply.client_id, null); assert.equal(reply.status, 'open', 'a person must answer');
    assert.equal(await scalar('select count(*)::int from app_contacts where customer_phone=$1 and exception is not null', [wife]), 0, 'nothing failed on the way');
    if (options.ad) assert.equal(await scalar('select outcome from app_ad_leads where customer_phone=$1', [wife]), 'no_client');
  }
});

await test('privacy: nobody can link that chat to the client, whichever way it is written', async () => {
  const wife = phone(), c = await newClient('nora', { other_phone: `+${wife}` });
  await link('nora', c.id, wife);
  const { chat } = await write(wife);
  assert.equal(await as(U.nora, () => scalar('select public.app_chat_link_client($1,$2)', [chat, c.id])), false, 'the second number does not link it either');
  await q(`update records set data = data || jsonb_build_object('client_link', $2::text) where id=$1`, [chat, c.id]);
  assert.equal((await rec(chat)).data.client_link, null);
  await q(`update records set data = data || jsonb_build_object('client_link', jsonb_build_array($2::text)) where id=$1`, [chat, c.id]);
  assert.equal((await rec(chat)).data.client_link, null);
  const own = (await write(c.number)).chat;
  assert.equal((await rec(own)).data.client_link, c.id, 'the client\'s own chat is linked as before');
});

await test('privacy: a chat that was the client\'s before the link leaves them, and the assistant stops there at once', async () => {
  const wife = phone(), wid = `${wife}@c.us`, c = await newClient('nora', { other_phone: `+${wife}` });
  const chat = chatRecord(wife);
  await q('insert into records(id,model_id,data) values($1,$2,$3)', [chat, MODEL.chats, JSON.stringify({ wid, phone: `+${wife}`, client_link: c.id })]);
  await q(`insert into app_wa_agent_conversations(session,chat_wid,client_id,last_inbound,status) values($1,$2,$3,now(),'active')`, [SHARED, wid, c.id]);
  const job = await scalar('insert into app_wa_agent_jobs(session,chat_wid,run_after) values($1,$2,now()) returning id', [SHARED, wid]);
  const message = await scalar(`insert into app_wa_agent_outbox(job_id,session,chat_wid,client_id,sequence,payload,conversation_version) values($1,$2,$3,$4,0,'{"kind":"text","text":"Synthetic"}',1) returning id`, [job, SHARED, wid, c.id]);
  assert.notEqual(await scalar('select app_private.wa_agent_block($1,$2)', [SHARED, wid]), 'linked_person');
  const { version } = (await q('select version from app_wa_agent_conversations where chat_wid=$1', [wid]))[0];
  await link('nora', c.id, wife);
  assert.equal((await rec(chat)).data.client_link, null);
  assert.equal(await scalar('select status from app_wa_agent_jobs where id=$1', [job]), 'suppressed');
  assert.equal(await scalar('select status from app_wa_agent_outbox where id=$1', [message]), 'cancelled');
  assert.ok((await q('select version from app_wa_agent_conversations where chat_wid=$1', [wid]))[0].version > version, 'an answer being written now is thrown away');
  for (const fn of ['wa_agent_block', 'wa_agent_block_unstopped']) {
    for (const [delivery, handoff] of [[false, false], [true, false], [true, true]]) {
      assert.equal(await scalar(`select app_private.${fn}($1,$2,now(),$3,$4)`, [SHARED, wid, delivery, handoff]), 'linked_person');
    }
  }
  // Switched on by hand: still off.
  await q(`update app_wa_agent_conversations set status='active', resumed_at=now() where chat_wid=$1`, [wid]);
  assert.equal(await scalar('select app_private.wa_agent_gate($1,$2)', [SHARED, wid]), false);
});

await test('privacy: the client\'s reminder goes to the client\'s chat, and nowhere when the relative\'s is the only one', async () => {
  const wife = phone(), c = await newClient('nora');
  const add = (number, ago) => q(`insert into app_wa_agent_conversations(session,chat_wid,client_id,last_inbound,status,updated_at) values($1,$2,$3,now(),'active',now()-$4::interval)`, [SHARED, `${number}@c.us`, c.id, ago]);
  await add(c.number, '2 hours'); await add(wife, '1 minute');
  const picked = () => scalar('select (app_private.wa_agent_followup_chat($1,null)).chat_wid', [c.id]);
  await link('nora', c.id, wife);
  await q(`update app_wa_agent_conversations set updated_at = now() - interval '1 minute' where chat_wid=$1`, [`${wife}@c.us`]);
  assert.equal(await picked(), `${c.number}@c.us`);
  await q('delete from app_wa_agent_conversations where chat_wid=$1', [`${c.number}@c.us`]);
  assert.equal(await picked(), null);
  await q(`update app_wa_agent_policy set config = jsonb_set(config, '{followups}', coalesce(config->'followups','{}') || '{"enabled":true,"after_visit":true,"appointment_reminders":true}')`);
  const held = [];
  for (const [kind, payload] of [['appointment_reminder', { message_ar: 'x', message_en: 'x', appointment_id: uuid(1), appointment_date: '2026-12-16T10:00:00Z' }],
    ['sequence_step', { sequence: 'assistant_after_visit', message_ar: 'x', message_en: 'x' }], ['sequence_step', { sequence: 'assistant_follow_up', message_ar: 'x', message_en: 'x' }]]) {
    held.push(await scalar(`insert into app_customer_outbox(workspace_id,kind,channel,company_number,customer_phone,template,payload,dedupe_key,client_id,scheduled_for) values($1,$2,'whatsapp',$3,$4,'t',$5,$6,$7,now()-interval '1 minute') returning id`,
      [SALES, kind, `waha:${SHARED}`, c.number, JSON.stringify(payload), `synthetic:${seq += 1}`, c.id]));
  }
  await scalar('select app_private.wa_agent_followup_tick(50)');
  for (const id of held) assert.deepEqual((await q('select status, cancel_reason from app_customer_outbox where id=$1', [id]))[0], { status: 'cancelled', cancel_reason: 'no_conversation' });
  assert.equal(await scalar('select count(*)::int from app_wa_agent_outbox where chat_wid=$1', [`${wife}@c.us`]), 0, 'nothing was written for the relative');
});

await test('a "stop" is each person\'s own: the relative\'s does not stop the client, nor the client\'s the relative, and so for the way back', async () => {
  const stop = (number, chat) => service(() => q('select public.app_wa_opt_out_file($1,$2,$3,now(),$4)', [`${number}@c.us`, chat, `synthetic-${seq += 1}`, 'Synthetic']));
  const start = (number) => service(() => q('select public.app_wa_opt_back_keyword($1,$2,now())', [`${number}@c.us`, `synthetic-${seq += 1}`]));
  const stopped = async (number) => (await scalar('select count(*)::int from app_whatsapp_opt_outs where chat_wid=$1', [`${number}@c.us`])) === 1;
  // A chat that never was the client's, and one the assistant held as the client's before the link.
  for (const before of [false, true]) {
    const wife = phone(), c = await newClient('nora');
    if (before) await q("insert into app_wa_agent_conversations(session,chat_wid,client_id,last_inbound,status) values($1,$2,$3,now(),'active')", [SHARED, `${wife}@c.us`, c.id]);
    await link('nora', c.id, wife);
    const theirs = await write(wife), own = await write(c.number);
    await stop(wife, theirs.chat);
    assert.deepEqual([await stopped(wife), await stopped(c.number)], [true, false], `the relative stops ${before}`);
    await start(wife);
    assert.deepEqual([await stopped(wife), await stopped(c.number)], [false, false]);
    await stop(c.number, own.chat);
    assert.deepEqual([await stopped(wife), await stopped(c.number)], [false, true], `the client stops ${before}`);
    await start(wife);
    assert.deepEqual([await stopped(wife), await stopped(c.number)], [false, true], 'the relative\'s way back is not the client\'s');
  }
});

await test('privacy: a relative\'s call is not the client\'s call, because the assistant reads the client\'s calls', async () => {
  const wife = phone(), c = await newClient('nora', { other_phone: `+${wife}` });
  await link('nora', c.id, wife);
  const before = await clients();
  const answered = await call(wife);
  assert.equal(answered.contact.client_id, null); assert.equal(answered.contact.exception, null);
  assert.deepEqual([answered.record.client_link ?? null, answered.log.contact_id], [null, null], 'the second number does not link it either');
  assert.equal(answered.task.data.client_id ?? null, null); assert.equal(answered.task.data.client_name, 'Synthetic wife');
  assert.equal(name(answered.task.data.sales_rep), 'ahmed', 'whoever answered');
  assert.equal(await scalar(`select count(*)::int from app_sales_interactions where client_id=$1 and source='inbound_call'`, [c.id]), 0);
  const record = uuid(8000 + (seq += 1));
  await q('insert into records(id,model_id,data) values($1,$2,$3)', [record, MODEL.phone_calls, JSON.stringify({ customer_phone: `+${wife}`, direction: 'outbound', client_link: c.id })]);
  assert.equal((await rec(record)).data.client_link, null);
  // The older door for calls, which makes a client of any caller.
  assert.equal(await scalar('select app_private.sales_intake($1,$2,$3)', [`synthetic:${seq += 1}`, 'missed_call', JSON.stringify({ phone: wife, at: new Date().toISOString() })]), null);
  assert.equal(await clients(), before);
});

await test('a missed call from a linked number: a task to call that number back, with the relative\'s name', async () => {
  const c = await newClient('nora'), father = phone();
  await link('nora', c.id, father, { name: 'Synthetic father', relationship: 'parent' });
  const { task, contact } = await call(father, { status: 'missed' });
  assert.equal(contact.client_id, null); assert.equal(contact.exception, null);
  assert.equal(task.data.call_missed, true); assert.equal(task.data.client_name, 'Synthetic father');
  assert.equal(task.data.caller_phone, father, 'the relative is called back, not the client');
  assert.equal(await clientOf(father), null);
});

await test('who called? the employee chooses the client: one link or two; the task closes and makes no client', async () => {
  const a = await newClient('nora'), b = await newClient('yusuf'), third = await newClient('nora'), son = phone();
  await link('nora', a.id, son, { name: 'Synthetic son', relationship: 'child' });
  assert.equal(await scalar('select app_private.linked_client_of($1)', [son]), a.id);
  await link('yusuf', b.id, son, { name: 'Synthetic nephew', relationship: 'relative' });
  assert.equal(await scalar('select app_private.linked_client_of($1)', [son]), null, 'the system does not guess');
  const before = await clients();
  const { task } = await call(son);
  assert.equal(task.data.client_name, son, 'two names: the number');
  const choices = await whose('ahmed', son);
  assert.deepEqual(choices.map((x) => [x.client_id, x.relationship, x.has_profile]), [[a.id, 'child', false], [b.id, 'relative', false]], 'whoever has the call to record learns of both');
  // Somebody who may see neither client has the call: the employee each is with, never the client's name.
  await quietly(`update records set data = data || jsonb_build_object('sales_rep',$2::text) where id=$1`, [task.id, U.salma]);
  assert.deepEqual((await whose('salma', son)).map((x) => [x.client_id, x.client_name, x.can_open, x.owner_name_en]), [[a.id, null, false, 'nora'], [b.id, null, false, 'yusuf']]);
  await quietly(`update records set data = data || jsonb_build_object('sales_rep',$2::text) where id=$1`, [task.id, U.ahmed]);
  const save = (payload) => as(U.ahmed, () => scalar('select public.app_call_result_save($1,$2,$3)', [task.id, 'linked_person', JSON.stringify(payload)]));
  await assert.rejects(save({}), /Choose the client/);
  await assert.rejects(save({ client_id: third.id }), /Choose the client/);
  const saved = await save({ client_id: b.id, note: 'Synthetic' });
  assert.deepEqual([saved.status, saved.call_result, saved.client_id, saved.client_created], ['completed', 'caller_other', null, false]);
  const { data } = await rec(task.id);
  assert.deepEqual([data.linked_client_id, data.caller_kind, data.caller_name, data.client_id ?? null], [b.id, 'linked_person', 'Synthetic nephew', null]);
  assert.deepEqual(await whose('salma', son), [], 'nothing to answer: nothing to see');
  assert.equal(await clients(), before);
});

await test('a message goes to the person who would answer the client, and that person can open the chat; the others can\'t', async () => {
  const c = await newClient('yusuf'), wife = phone();
  await link('yusuf', c.id, wife);
  const { chat } = await write(wife);
  const reply = await replyOf(wife);
  const answers = name(reply.assigned_user_id);
  assert.equal(reply.assigned_user_id, await scalar('select (app_private.response_route($1,$2,now())).assigned_user_id', [SALES, c.id]), 'as for the client\'s own message');
  const sees = (who) => as(U[who], async () => [(await q('select id from records where id=$1', [chat])).length, (await q('select id from chat_messages where conversation_record_id=$1', [chat])).length]);
  for (const who of new Set(['yusuf', 'manager', answers])) assert.deepEqual(await sees(who), [1, 1], who);
  const other = ['salma', 'nora'].find((who) => who !== answers && who !== name(reply.backup_user_id));
  for (const who of [other, 'viewer', 'outsider']) assert.deepEqual(await sees(who), [0, 0], who);
  await as(U.yusuf, () => q('select public.app_chat_mark_read($1,$2)', [chat, [SHARED]]));
  await assert.rejects(as(U[other], () => q('select public.app_chat_mark_read($1,$2)', [chat, [SHARED]])), /not available/);
  const board = await as(reply.assigned_user_id, () => scalar('select public.app_response_board(false)'));
  assert.equal(board.obligations.find((o) => o.customer_phone === wife).linked_person, 'Synthetic wife');
  assert.ok((await q(`select 1 from notifications where kind='level_zero_duty_whatsapp' and title_en like '%Synthetic wife%' and user_id=$1`, [reply.assigned_user_id])).length >= 1);
});

// 20261214220000 gives whoever holds an open reply that one conversation.
await test('whoever must answer a relative now reads that one chat through the open reply, and nothing of the client', async () => {
  const c = await newClient('nora'), wife = phone();
  await link('nora', c.id, wife);
  const { chat } = await write(wife), own = (await write(c.number)).chat;
  const sees = (id) => as(U.salma, async () => (await q('select id from records where id=$1', [id])).length);
  assert.deepEqual([await sees(chat), await sees(own), await sees(c.id)], [0, 0, 0]);
  await q('update app_response_obligations set assigned_user_id=$2, backup_user_id=null where customer_phone=$1', [wife, U.salma]);
  assert.deepEqual([await sees(chat), await sees(own), await sees(c.id)], [0, 0, 0], 'no record opens: only the reply\'s own questions answer');
  const ask = (fn, id) => as(U.salma, () => scalar(`select public.${fn}($1)`, [id]));
  const access = await ask('app_open_reply_access', chat);
  assert.equal(access.access, 'open_reply'); assert.equal(JSON.stringify(access).includes('Client '), false, 'the client is not named');
  assert.equal((await ask('app_open_reply_messages', chat)).messages.length, 1);
  assert.equal((await ask('app_open_reply_access', own)).access, 'none');
  assert.deepEqual((await whose('salma', wife)).map((x) => [x.client_id, x.can_open]), [[c.id, false]]);
  assert.deepEqual((await whose('salma', wife)).map((x) => [x.client_name, x.owner_name_en]), [[null, 'nora']], 'the employee the client is with, not the client');
  await assert.rejects(as(U.salma, () => q('select public.app_chat_mark_read($1,$2)', [chat, [SHARED]])), /not available/);
});

await test('the client moves to another employee: their linked people and the waiting reply go along; the old employee sees neither', async () => {
  const c = await newClient('nora'), wife = phone();
  const person = await link('nora', c.id, wife);
  const { chat } = await write(wife);
  await q('update app_response_obligations set assigned_user_id=$2, backup_user_id=null where customer_phone=$1', [wife, U.nora]);
  const reads = (who) => as(U[who], async () => (await q('select id from records where id=$1', [chat])).length);
  assert.deepEqual([await reads('nora'), await reads('yusuf')], [1, 0]);
  const summary = await as(U.manager, () => scalar('select public.app_sales_owner_move_summary($1,$2)', [[c.id], U.yusuf]));
  const stamp = JSON.stringify(summary).match(/"stamp":"([0-9a-f]+)"/)[1];
  await as(U.manager, () => scalar('select public.app_sales_owner_move($1,$2)', [JSON.stringify([{ client_id: c.id, to: U.yusuf, stamp }]), crypto.randomUUID()]));
  assert.deepEqual((await people('yusuf', c.id)).map((p) => [p.id, p.phone]), [[person.id, wife]]);
  await assert.rejects(people('nora', c.id), /cannot see this client/);
  await assert.rejects(link('nora', c.id, wife, { id: person.id, version: 1, name: 'Changed' }), /Permission required/);
  const held = name((await replyOf(wife)).assigned_user_id);
  // On a shared line the reply moves only to who may hold it now, as the client's own (owner_move_scan).
  const eligible = await scalar('select app_private.response_eligible($1,$2,(select coverage from app_response_obligations where customer_phone=$3 limit 1),now())', [SALES, U.yusuf, wife]);
  assert.equal(held, eligible ? 'yusuf' : 'nora');
  assert.equal(await reads('yusuf'), 1);
  if (eligible) assert.equal(await reads('nora'), 0);
  assert.deepEqual((await whose('yusuf', wife)).map((x) => x.can_open), [true]);
  if (eligible) assert.deepEqual(await whose('nora', wife), []);
  assert.equal((await rec(chat)).data.client_link ?? null, null, 'still nobody\'s chat');
  return eligible ? 'the reply moved' : 'the reply stayed by the duty rule';
});

await test('a chat whose id hides the number is recognised when its record knows the number', async () => {
  const c = await newClient('nora'), wife = phone(), chat = uuid(95000000 + (seq += 1)), wid = `7${wife}1@lid`;
  await q('insert into records(id,model_id,data) values($1,$2,$3)', [chat, MODEL.chats, JSON.stringify({ wid, phone: `+${wife}`, client_link: c.id })]);
  await q("insert into app_wa_agent_conversations(session,chat_wid,client_id,last_inbound,status) values($1,$2,$3,now(),'active')", [SHARED, wid, c.id]);
  await link('nora', c.id, wife);
  assert.equal((await rec(chat)).data.client_link, null);
  assert.equal(await scalar('select app_private.wa_agent_block($1,$2)', [SHARED, wid]), 'linked_person');
  assert.equal(await scalar('select status from app_wa_agent_conversations where chat_wid=$1', [wid]), 'paused');
  // It left the client, not the client's employee.
  await q(`insert into chat_messages(id,chat_wid,conversation_record_id,device_id,flow,kind,body,date) values($1,$2,$3,$4,'in','text','Synthetic',now())`, [`lid-${seq += 1}`, wid, chat, SHARED]);
  await onRecord(chat, SHARED, 'Synthetic');
  const sees = (who) => as(U[who], async () => [(await q('select id from records where id=$1', [chat])).length, (await q('select id from chat_messages where chat_wid=$1', [wid])).length]);
  for (const who of ['nora', 'manager']) assert.deepEqual(await sees(who), [1, 1], who);
  for (const who of ['yusuf', 'viewer', 'outsider']) assert.deepEqual(await sees(who), [0, 0], who);
});

// Whoever may edit a client can link any number, also one that writes to another department.
const TENANTS = 'app_tenants', SECRET = 'Synthetic text for the other department';
const readsOf = (who, chat) => as(U[who], async () => ({
  record: (await q('select data from records where id=$1', [chat])).length,
  messages: (await q('select device_id, body from chat_messages where conversation_record_id=$1 order by device_id', [chat])).map((m) => m.device_id),
  text: JSON.stringify([await q('select data from records where model_id=$1', [MODEL.chats]), await q('select * from chat_messages')]).includes(SECRET),
}));
const marks = (who, chat) => as(U[who], () => scalar('select public.app_chat_mark_read($1)', [chat])).then(() => true, (e) => { assert.match(e.message, /not available/); return false; });
/** Directly by the chat's id: opening it, and for the employee marking it as read. Whoever sees every conversation may mark any chat, linked or not (record_allowed). */
const opens = async (who, chat) => {
  const normal = (await as(U[who], () => scalar('select public.app_open_reply_access($1)', [chat]))).access === 'normal';
  if (who !== 'manager') assert.equal(await marks(who, chat), normal);
  return normal;
};
const open = { record: 1, messages: [SHARED], text: false }, closed = { record: 0, messages: [SHARED], text: false };

await test('privacy: linking a number that also writes to another department opens only its messages on the Sales lines', async () => {
  const c = await newClient('nora'), tenant = phone();
  const { chat } = await write(tenant, { line: TENANTS, webhook: false, text: SECRET });
  const before = [await marks('nora', chat), await marks('manager', chat)];
  await link('nora', c.id, tenant);
  assert.deepEqual([await marks('nora', chat), await marks('manager', chat)], before, 'the link changes nothing there');
  assert.equal(before[0], false);
  for (const who of ['nora', 'manager']) assert.deepEqual(await readsOf(who, chat), { ...closed, messages: [] }, who);
  await write(tenant);
  await write(tenant);
  for (const who of ['nora', 'manager']) {
    assert.deepEqual(await readsOf(who, chat), { ...closed, messages: [SHARED, SHARED] }, who);
    assert.equal(await opens(who, chat), false, `${who} by the chat's id`);
  }
  for (const who of ['yusuf', 'viewer', 'outsider']) assert.deepEqual(await readsOf(who, chat), { record: 0, messages: [], text: false }, who);
  // Whoever must answer it does so through the open reply, which shows the Sales lines too.
  await write(tenant);
  await q('update app_response_obligations set assigned_user_id=$2, backup_user_id=null where customer_phone=$1', [tenant, U.nora]);
  assert.equal((await as(U.nora, () => scalar('select public.app_open_reply_access($1)', [chat]))).access, 'open_reply');
  const shown = await as(U.nora, () => scalar('select public.app_open_reply_messages($1)', [chat]));
  assert.deepEqual([shown.messages.length, JSON.stringify(shown).includes(SECRET)], [3, false]);
});

await test('privacy: a Sales-only chat is open to the client\'s employee and the manager, and its record closes once another department\'s line is on it', async () => {
  const c = await newClient('nora'), wife = phone();
  await link('nora', c.id, wife);
  const { chat } = await write(wife);
  for (const who of ['nora', 'manager']) { assert.deepEqual(await readsOf(who, chat), open, who); assert.equal(await opens(who, chat), true, who); }
  await write(wife, { line: TENANTS, webhook: false, text: SECRET });
  for (const who of ['nora', 'manager']) { assert.deepEqual(await readsOf(who, chat), closed, who); assert.equal(await opens(who, chat), false, who); }
});

await test('privacy: the same for a chat whose id hides the number', async () => {
  const c = await newClient('nora'), wife = phone(), chat = uuid(95000000 + (seq += 1)), wid = `7${wife}1@lid`;
  const says = async (line, text) => {
    await q(`insert into chat_messages(id,chat_wid,conversation_record_id,device_id,flow,kind,body,date) values($1,$2,$3,$4,'in','text',$5,now())`, [`lid-${seq += 1}`, wid, chat, line, text]);
    await onRecord(chat, line, text);
  };
  await q('insert into records(id,model_id,data) values($1,$2,$3)', [chat, MODEL.chats, JSON.stringify({ wid, phone: `+${wife}` })]);
  await link('nora', c.id, wife);
  await says(SHARED, 'Synthetic');
  for (const who of ['nora', 'manager']) { assert.deepEqual(await readsOf(who, chat), open, who); assert.equal(await opens(who, chat), true, who); }
  await says(TENANTS, SECRET);
  for (const who of ['nora', 'manager']) { assert.deepEqual(await readsOf(who, chat), closed, who); assert.equal(await opens(who, chat), false, who); }
});

await test('privacy: a chat\'s record opens only when every line it names is a Sales line, wherever it names it', async () => {
  const c = await newClient('nora'), wife = phone();
  await link('nora', c.id, wife);
  const { chat } = await write(wife), kept = (await rec(chat)).data, M = { last_message_preview: SECRET };
  const on = async (change) => { await q('update records set data=$2 where id=$1', [chat, JSON.stringify({ ...kept, ...change })]); return (await as(U.nora, () => q('select id from records where id=$1', [chat]))).length; };
  for (const [label, change, want] of [
    ['both Sales lines', { lines: [SHARED, LINE], line_meta: { [SHARED]: {}, [LINE]: {} } }, 1],
    ['an old record with its first line only', { lines: undefined, line_meta: undefined }, 1],
    ['the first line', { device_id: TENANTS }, 0], ['the first line as an object', { device_id: { id: TENANTS } }, 0],
    ['one of the lines', { lines: [SHARED, TENANTS] }, 0], ['only a line\'s own preview', { line_meta: { [SHARED]: {}, [TENANTS]: M } }, 0],
    ['lines that are no list', { lines: TENANTS }, 0], ['previews that are no list by line', { line_meta: [M] }, 0],
    ['no line at all', { device_id: undefined, lines: undefined, line_meta: undefined }, 0], ['empty ones', { device_id: null, lines: [], line_meta: {} }, 0],
  ]) assert.equal(await on(change), want, label);
  await on({});
  // The messages ask their own line, whatever the record forgot.
  await q(`insert into chat_messages(id,chat_wid,conversation_record_id,device_id,flow,kind,body,date) values($1,$2,$3,$4,'in','text',$5,now())`, [`late-${seq += 1}`, `${wife}@c.us`, chat, TENANTS, SECRET]);
  for (const who of ['nora', 'manager']) assert.deepEqual(await readsOf(who, chat), open, who);
  // A line that stops being a Sales line takes its chats along.
  await q("update app_whatsapp_connections set inbound_enabled=false where session_name=$1", [SHARED]);
  try { for (const who of ['nora', 'manager']) assert.deepEqual(await readsOf(who, chat), { record: 0, messages: [], text: false }, who); }
  finally { await q('update app_whatsapp_connections set inbound_enabled=true where session_name=$1', [SHARED]); }
});

for (const how of ['removed', 'number corrected']) await test(`after the person is ${how}, their old chat is still not the client's: the reminder goes to the client's chat, and a stop there is their own`, async () => {
  const c = await newClient('nora'), wife = phone(), right = phone(), id = uuid(7000 + (seq += 1));
  const add = (number, ago) => q(`insert into app_wa_agent_conversations(session,chat_wid,client_id,last_inbound,status,updated_at) values($1,$2,$3,now(),'active',now()-$4::interval)`, [SHARED, `${number}@c.us`, c.id, ago]);
  await add(c.number, '2 hours'); await add(wife, '1 minute');
  const person = await link('nora', c.id, wife, { id });
  if (how === 'removed') await unlink('nora', id, person.version);
  else {
    await link('nora', c.id, right, { id, version: person.version });
    assert.deepEqual((await people('nora', c.id)).map((p) => [p.id, p.phone]), [[id, right]], 'one person, with the new number');
    const [trace] = await q('select name, removed_by from app_client_people where client_id=$1 and phone=$2 and removed_at is not null', [c.id, wife]);
    assert.deepEqual([trace.name, name(trace.removed_by)], ['Synthetic wife', 'nora'], 'the old number leaves a trace');
  }
  await q("update app_wa_agent_conversations set updated_at = now() + interval '1 minute' where chat_wid=$1", [`${wife}@c.us`]);
  assert.equal(await scalar('select (app_private.wa_agent_followup_chat($1,null)).chat_wid', [c.id]), `${c.number}@c.us`);
  await service(() => q('select public.app_wa_opt_out_file($1,null,$2,now(),$3)', [`${wife}@c.us`, `synthetic-${seq += 1}`, 'Synthetic']));
  assert.deepEqual((await q('select chat_wid from app_whatsapp_opt_outs where chat_wid = any($1)', [[`${wife}@c.us`, `${c.number}@c.us`]])).map((r) => r.chat_wid), [`${wife}@c.us`]);
});

await test('on a salesperson\'s own line the line\'s owner answers', async () => {
  const c = await newClient('nora'), wife = phone();
  await link('nora', c.id, wife);
  await write(wife, { line: LINE });
  assert.equal(name((await replyOf(wife)).assigned_user_id), 'salma');
  await scalar('select app_private.response_tick(now())');
  assert.equal(name((await replyOf(wife)).assigned_user_id), 'salma');
  assert.equal(await clientOf(wife), null);
});

await test('linked with a profile of their own: their message and call open their own, as any client\'s', async () => {
  const c = await newClient('nora'), brother = await newClient('yusuf');
  await link('nora', c.id, brother.number, { name: 'Synthetic brother', relationship: 'sibling' });
  const { chat, captured, queued } = await write(brother.number);
  assert.equal(captured, brother.id); assert.equal((await rec(chat)).data.client_link, brother.id);
  assert.notEqual(queued.reason, 'client_required'); assert.notEqual(queued.blocked_by, 'linked_person');
  assert.equal(await scalar('select client_id from app_wa_agent_conversations where chat_wid=$1', [`${brother.number}@c.us`]), brother.id, 'never the other client');
  assert.equal((await call(brother.number)).contact.client_id, brother.id);
  const [mine] = await people('nora', c.id);
  assert.deepEqual([mine.has_profile, mine.own_client_id], [true, null], 'nora may not open yusuf\'s client');
  assert.equal((await people('manager', c.id))[0].own_client_id, brother.id);
});

await test('becomes a buyer: a profile of their own, the link stays, and their chat opens it from then on', async () => {
  const c = await newClient('nora'), wife = phone();
  await link('nora', c.id, wife);
  const { chat } = await write(wife);
  const mine = await as(U.nora, () => scalar('select public.app_sales_client_with_colleague($1)', [`+${wife}`]));
  assert.equal(mine.state, 'free'); assert.equal(mine.linked, true);
  assert.deepEqual(mine.linked_to.map((x) => [x.client_id, x.relationship]), [[c.id, 'wife']]);
  const id = uuid(5000 + (seq += 1));
  await as(U.nora, () => q('select public.record_save($1,$2,$3,$4,$5)', [MODEL.clients, id, JSON.stringify({ client_name: 'Synthetic wife', phone_number: `+${wife}`, creation_source: 'manual', initial_action: 'none' }), null, null]));
  assert.equal(await clientOf(wife), id);
  assert.deepEqual((await people('nora', c.id)).map((p) => [p.phone, p.own_client_id]), [[wife, id]]);
  const again = await write(wife);
  assert.equal(again.captured, id); assert.equal((await rec(chat)).data.client_link, id);
});

await test('a colleague who looks the number up learns that it is linked, not to whom', async () => {
  const c = await newClient('nora'), wife = phone();
  await link('nora', c.id, wife);
  assert.deepEqual(await as(U.yusuf, () => scalar('select public.app_sales_client_with_colleague($1)', [`+${wife}`])), { state: 'free', linked: true, linked_to: [] });
  assert.deepEqual(await whose('yusuf', wife), []);
});

await test('a form they fill in themselves makes their own profile', async () => {
  const c = await newClient('nora'), wife = phone();
  await link('nora', c.id, wife);
  const id = await scalar('select app_private.sales_intake($1,$2,$3)', [`synthetic:${seq += 1}`, 'website', JSON.stringify({ phone: wife, at: new Date().toISOString() })]);
  assert.equal(await clientOf(wife), id); assert.notEqual(id, c.id);
});

await test('the link is removed: the number is an unknown one again, and the next message makes a client', async () => {
  const c = await newClient('nora'), wife = phone();
  const person = await link('nora', c.id, wife);
  await write(wife);
  await unlink('nora', person.id, person.version);
  assert.deepEqual(await people('nora', c.id), []);
  const { captured, chat } = await write(wife);
  assert.ok(captured); assert.equal(captured, await clientOf(wife)); assert.equal((await rec(chat)).data.client_link, captured); assert.notEqual(captured, c.id);
  const [kept] = await q('select removed_by, removed_at from app_client_people where id=$1', [person.id]);
  assert.equal(name(kept.removed_by), 'nora'); assert.ok(kept.removed_at);
  await assert.rejects(link('nora', c.id, wife, { id: person.id, version: 2 }), /no longer linked/);
});

await test('who may: the client\'s employee and the manager; not a colleague, not who only looks, not an outsider', async () => {
  const c = await newClient('nora'), wife = phone();
  const person = await link('nora', c.id, wife);
  for (const who of ['yusuf', 'viewer', 'outsider']) {
    await assert.rejects(link(who, c.id, phone()), /Permission required/, who);
    await assert.rejects(link(who, c.id, wife, { id: person.id, version: 1, name: 'Changed' }), /Permission required/, who);
    await assert.rejects(unlink(who, person.id, 1), /Permission required/, who);
  }
  for (const who of ['yusuf', 'outsider']) await assert.rejects(people(who, c.id), /cannot see this client/, who);
  assert.equal((await people('viewer', c.id)).length, 1, 'who may see the client sees the section');
  assert.equal((await link('manager', c.id, wife, { id: person.id, version: 1, name: 'Synthetic name' })).version, 2);
  for (const who of ['owner', 'nora']) await assert.rejects(as(U[who], () => q('select * from app_client_people')), /permission denied/);
  await db.exec('SET ROLE anon');
  for (const sql of [`select public.app_client_people('${c.id}')`, `select public.app_linked_person('x')`, `select public.app_client_person_remove('${person.id}',1)`, `select public.app_client_person_save('${c.id}','${person.id}','{}')`]) await assert.rejects(q(sql), /permission denied/);
  await reset();
});

await test('only a corrected number leaves a trace, and a number corrected there and back works', async () => {
  const c = await newClient('nora'), a = phone(), b = phone(), id = uuid(7000 + (seq += 1));
  const traces = async () => (await q('select phone from app_client_people where client_id=$1 and removed_at is not null order by removed_at, phone', [c.id])).map((r) => r.phone);
  await link('nora', c.id, a, { id });
  await link('nora', c.id, a, { id, version: 1, name: 'Synthetic name', relationship: 'friend' });
  assert.deepEqual(await traces(), [], 'a name and a relationship only');
  await link('nora', c.id, b, { id, version: 2 });
  assert.deepEqual(await traces(), [a]);
  await link('nora', c.id, a, { id, version: 3 });
  assert.deepEqual((await traces()).sort(), [a, b].sort());
  assert.deepEqual((await people('nora', c.id)).map((p) => [p.id, p.phone]), [[id, a]]);
  assert.equal((await write(a)).captured, null, 'linked again');
  assert.ok((await write(b)).captured, 'an unknown number again');
});

await test('what the section refuses, pressing twice, and a change made meanwhile', async () => {
  const c = await newClient('nora'), wife = phone(), id = uuid(7000 + (seq += 1));
  await assert.rejects(link('nora', c.id, c.number), /own number/);
  await assert.rejects(link('nora', c.id, wife.slice(0, 8)), /complete phone number/);
  await assert.rejects(link('nora', c.id, wife, { name: ' ' }), /name/);
  await assert.rejects(link('nora', c.id, wife, { relationship: 'neighbour' }), /relationship/);
  const first = await link('nora', c.id, wife, { id });
  assert.deepEqual(await link('nora', c.id, wife, { id }), first, 'pressed twice');
  assert.equal((await people('nora', c.id)).length, 1);
  await assert.rejects(link('manager', c.id, wife), /already linked/);
  await link('manager', c.id, wife, { id, version: 1, relationship: 'other' });
  await assert.rejects(link('nora', c.id, wife, { id, version: 1, relationship: 'friend' }), /version_mismatch/);
  await assert.rejects(unlink('nora', id, 1), /version_mismatch/);
});

await test('a number nobody is linked to: messages and calls do what they did before', async () => {
  const stranger = phone();
  const { captured, chat } = await write(stranger);
  assert.ok(captured); assert.equal(captured, await clientOf(stranger)); assert.equal((await rec(chat)).data.client_link, captured);
  const caller = await call(phone());
  assert.equal(caller.task.data.client_id ?? null, null);
  assert.deepEqual(await whose('nora', stranger), []);
});

console.log(`${passed} checks passed`);
process.exit(process.exitCode ?? 0);

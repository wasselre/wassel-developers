// Local PGlite checks for 20261214130000 (owner, 13 Dec 2026): a new customer who writes to a salesperson's own WhatsApp
// line is that salesperson's. On every migration of the repository (lib/all-migrations-database.mjs). The twenty cases of
// on shift, off shift and leave, each through the webhook, the queue and an ad, are in test-whatsapp-capture-database.mjs;
// here: an owner who is gone, what happens later to an open call or reply, the notices, the assistant, and shared lines.
// Synthetic data only; nothing is sent. Run with: node scripts/test-line-owner-database.mjs
import assert from 'node:assert/strict';

// The database takes now() from Date, so the test lives at the moments it names.
const RealDate = globalThis.Date;
let shift = 0;
globalThis.Date = class Date extends RealDate {
  constructor(...args) { if (args.length) super(...args); else super(RealDate.now() + shift); }
  static now() { return RealDate.now() + shift; }
};
const riyadh = (local) => new RealDate(`${local}:00+03:00`).toISOString();
const at = (local) => { shift = RealDate.parse(riyadh(local)) - RealDate.now(); };
at('2026-12-14T09:00');
const { allMigrationsDatabase } = await import('./lib/all-migrations-database.mjs');
const db = await allMigrationsDatabase();

const q = async (sql, args = []) => (await db.query(sql, args)).rows;
const scalar = async (sql, args = []) => Object.values((await q(sql, args))[0] ?? { v: null })[0];
const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const U = { owner: uuid(1), manager: uuid(2), ahmed: uuid(3), yusuf: uuid(4), nora: uuid(5), salma: uuid(7) };
const name = (id) => Object.entries(U).find(([, value]) => value === (Array.isArray(id) ? id[0] : id))?.[0] ?? null;
const as = (user) => db.exec(`SET ROLE authenticated; SELECT set_config('test.auth_uid','${user}',false)`);
const reset = () => db.exec(`RESET ROLE; SELECT set_config('test.auth_uid','',false)`);
// People are made as the sign-up does it, past the guards of the live tables.
const quietly = async (sql, args) => { await db.exec('SET session_replication_role = replica'); try { await q(sql, args); } finally { await db.exec('SET session_replication_role = origin'); } };
for (const [who, id] of Object.entries(U)) {
  await q('insert into auth.users(id,email) values($1,$2)', [id, `${who}@example.test`]);
  await quietly('insert into users(id,name_ar,name_en,email,auth_uid,is_active,profile_id) values($1,$2,$2,$3,$1,true,(select id from profiles limit 1)) on conflict (id) do nothing', [id, who, `${who}@example.test`]);
}
await q('insert into app_system_owners(user_id) values($1) on conflict do nothing', [U.owner]);
const SALES = await scalar(`select id from app_workspaces where kind='sales'`);
const role = (key) => scalar('select id from app_workspace_roles where workspace_id=$1 and key=$2', [SALES, key]);
const save = async (fn, action, payload) => { await as(U.owner); try { return await scalar(`select public.${fn}($1,$2,$3)`, [SALES, action, JSON.stringify(payload)]); } finally { await reset(); } };
await save('app_access_save', 'member_save', { user_id: U.manager, role_ids: [await role('manager')] });
await save('app_access_save', 'member_save', { user_id: U.ahmed, role_ids: [await role('customer_service')] });
for (const who of ['yusuf', 'nora', 'salma']) await save('app_access_save', 'member_save', { user_id: U[who], role_ids: [await role('agent')] });
// Yusuf works every evening (the role's hours). Nora and Salma have Tuesday only, 16:00 to 22:00.
for (const who of ['nora', 'salma']) await save('app_coverage_save', 'member_schedule_save', { user_id: U[who], mode: 'off', days: [0, 1, 3, 4, 5, 6], start_time: '00:00', end_time: '24:00' });
await q(`update app_workspaces set settings = jsonb_set(settings, '{capture}', jsonb_build_object('enabled', true, 'since', '2026-01-01T00:00:00Z'::text)) where id=$1`, [SALES]);
const LINE = 'app_line', SHARED = 'app_shared';
await q(`insert into app_whatsapp_connections(session_name, expected_phone, purpose, label_ar, label_en, pairing_enabled, paired_phone, inbound_enabled) values
  ($1,'+966' || '500000099','sales','خط نورة','Nora line',true,'+966' || '500000099',true), ($2,'+966' || '500000098','sales','مشترك','Shared',true,'+966' || '500000098',true)`, [LINE, SHARED]);
const lineOf = (who) => q('update app_whatsapp_connections set owner_user_id=$1 where session_name=$2', [who && U[who], LINE]);
await lineOf('nora');

let n = 0;
const drain = async () => { for (let i = 0; i < 40; i += 1) { const r = await scalar('select app_private.capture_drain_one()'); assert.notEqual(r, 'failed', 'a queue item failed'); if (r === 'empty') return; } throw new Error('the queue did not empty'); };
/** A customer writes; the webhook asks for the customer first, then the queue runs, as in real use. */
const write = async (phone, { line = LINE, ad = null, webhook = true } = {}) => {
  n += 1;
  const id = `false_${phone}@c.us_M${n}`, chat = uuid(9000 + Number(phone.slice(-3)));
  await q(`insert into chat_messages(id,chat_wid,conversation_record_id,device_id,flow,kind,body,from_phone,date,meta) values($1,$2,$3,$4,'in','text','Synthetic',$5,now(),$6)`,
    [id, `${phone}@c.us`, chat, line, `+${phone}`, JSON.stringify(ad ? { ad: { ad_id: ad, ad_title: 'Synthetic ad' } } : {})]);
  if (webhook) { await db.exec('SET ROLE service_role'); try { await q('select public.app_sales_intake($1,$2,$3)', [`whatsapp:${id}`, ad ? 'whatsapp_ad' : 'whatsapp', JSON.stringify({ phone, at: new Date().toISOString() })]); } finally { await reset(); } }
  await drain();
  return { id, chat };
};
let seq = 0;
const newPhone = () => `966512${String(600 + (seq += 1)).padStart(6, '0')}`;
const clientId = (phone) => scalar('select app_private.lz_client_by_phone($1)', [phone]);
const state = async (phone) => {
  const cid = await clientId(phone), client = await scalar('select data from records where id=$1', [cid]);
  const [call] = await q(`select r.id, r.data from records r join models m on m.id=r.model_id where m.name='followups' and r.data->>'sales_event_key'=$1`, [`initial:${cid}`]);
  const [reply] = await q('select * from app_response_obligations where customer_phone=$1 order by created_at desc limit 1', [phone]);
  return { cid, client, call, reply, who: { customer: name(client?.client_owner), call: name(call?.data.sales_rep), reply: name(reply?.assigned_user_id) } };
};
const everOwner = async (cid) => [...new Set((await q('select after from app_record_history where record_id=$1 order by id', [cid])).filter((h) => h.after && 'client_owner' in h.after).map((h) => name(h.after.client_owner)))];
const told = async (phone) => (await q(`select user_id, kind, body_en, body_ar from notifications where title_en like '%' || $1 || '%' order by created_at`, [phone])).map((x) => ({ who: name(x.user_id), kind: x.kind.replace('level_zero_', ''), en: x.body_en, ar: x.body_ar }));
const member = (who, status) => q('update app_workspace_members set status=$2 where user_id=$1', [U[who], status]);
const leave = (who, from, to, cover = null) => q('insert into app_member_absences(workspace_id,user_id,starts_at,ends_at,cover_user_id) values($1,$2,$3,$4,$5)', [SALES, U[who], riyadh(from), riyadh(to), cover && U[cover]]);
const back = () => q('delete from app_member_absences');
const ticks = async () => { await scalar('select app_private.response_tick(now())'); await scalar('select app_private.duty_tick(now())'); };

let passed = 0;
const test = async (label, body) => { try { await body(); passed += 1; console.log('ok', label); } catch (e) { console.error('FAIL', label); console.error(e.message, e.where ?? ''); process.exit(1); } };

await test('off shift: only the owner is ever named or told, the notice says which line and which day, and the clock takes nothing away', async () => {
  at('2026-12-14T18:00');
  const phone = newPhone();
  await write(phone);
  const s = await state(phone);
  assert.deepEqual(s.who, { customer: 'nora', call: 'nora', reply: 'nora' });
  assert.equal(s.client.creation_line, LINE);
  assert.deepEqual(await everOwner(s.cid), ['nora'], 'no other name was ever written');
  assert.equal(new Date(s.call.data.service_due_at).toISOString(), riyadh('2026-12-15T16:05'));
  assert.equal(new Date(s.call.data.scheduled_datetime).toISOString(), riyadh('2026-12-15T16:00'));
  const target = await scalar(`select target_minutes from app_service_rules where workspace_id=$1 and what='message_reply'`, [SALES]);
  assert.equal(new Date(s.reply.due_at).toISOString(), new Date(Date.parse(riyadh('2026-12-15T16:00')) + target * 60_000).toISOString());
  const clock = `16:${String(target).padStart(2, '0')}`;
  assert.deepEqual(await told(phone), [{ who: 'nora', kind: 'duty_whatsapp', en: `Reply on your own WhatsApp line by ${clock} on Tuesday.`, ar: `الرد من خط واتساب الخاص بك قبل ${clock} يوم الثلاثاء.` }]);
  for (const when of ['2026-12-14T18:10', '2026-12-14T21:00', '2026-12-15T16:01']) { at(when); await ticks(); assert.deepEqual((await state(phone)).who, { customer: 'nora', call: 'nora', reply: 'nora' }, when); }
  at('2026-12-14T18:00');
});

await test('an ad on the line: the same person and the same deadline, and the owner is told to call', async () => {
  const phone = newPhone();
  await write(phone, { ad: '120252392129360732' });
  const s = await state(phone);
  assert.deepEqual(s.who, { customer: 'nora', call: 'nora', reply: 'nora' });
  assert.equal(new Date(s.call.data.service_due_at).toISOString(), riyadh('2026-12-15T16:05'));
  assert.equal(new Date(s.call.data.scheduled_datetime).toISOString(), riyadh('2026-12-15T16:00'), 'the ad does not pull the call back to now');
  assert.deepEqual([...new Set((await told(phone)).map((x) => `${x.who} ${x.kind}`))].sort(), ['nora duty_call', 'nora duty_whatsapp']);
});

await test('an owner who is gone: a new customer goes to the person on duty; an open call and its reply follow at once, and the customer stays', async () => {
  const gone = { removed: [() => member('nora', 'removed'), () => member('nora', 'active')],
    inactive: [() => quietly('update users set is_active=false where id=$1', [U.nora]), () => quietly('update users set is_active=true where id=$1', [U.nora])] };
  for (const [how, [go, again]] of Object.entries(gone)) {
    at('2026-12-14T18:00');
    const open = newPhone(), fresh = newPhone();
    await write(open);
    await go();
    await write(fresh);
    const s = await state(fresh);
    assert.deepEqual(s.who, { customer: 'yusuf', call: 'yusuf', reply: 'yusuf' }, how);
    assert.equal(s.client.creation_line, undefined, 'nobody owns the line');
    assert.equal(name(await scalar('select app_private.line_handover_person($1,$2)', [LINE, s.cid])), 'yusuf', 'the customer has an owner now: theirs, whoever the line belonged to (20261216120000)');
    at('2026-12-14T18:30');
    await ticks(); await ticks();
    const left = await state(open);
    assert.deepEqual(left.who, { customer: 'nora', call: 'yusuf', reply: 'yusuf' }, 'no customer moves by itself');
    assert.ok(Date.parse(left.call.data.service_due_at) < Date.parse(riyadh('2026-12-14T18:40')), 'the customer does not wait for a shift that will not come');
    assert.ok(Date.parse(left.reply.due_at) < Date.parse(riyadh('2026-12-14T18:40')));
    const notice = (await told(open)).filter((x) => x.kind === 'duty_whatsapp' && x.who === 'yusuf');
    assert.equal(notice.length, 1, 'told once');
    assert.match(notice[0].en, /^Reply on the WhatsApp line "Nora line" by 18:\d\d\.$/);
    assert.match(notice[0].ar, /^الرد من خط واتساب «خط نورة» قبل 18:\d\d\.$/);
    await again();
  }
  at('2026-12-14T18:00');
});

await test('an owner who cannot take Sales customers counts as gone', async () => {
  await save('app_access_save', 'role_save', { name_en: 'No clients', name_ar: 'No clients', permissions: [{ key: 'followups.view', scope: 'own' }] });
  await save('app_access_save', 'member_save', { user_id: U.nora, role_ids: [await scalar(`select id from app_workspace_roles where workspace_id=$1 and name_en='No clients'`, [SALES])] });
  const basic = await role('member'), kept = await scalar(`select scope from app_workspace_role_permissions where role_id=$1 and permission_key='clients.view'`, [basic]);
  await q(`delete from app_workspace_role_permissions where role_id=$1 and permission_key='clients.view'`, [basic]);
  const phone = newPhone();
  await write(phone);
  assert.deepEqual((await state(phone)).who, { customer: 'yusuf', call: 'yusuf', reply: 'yusuf' });
  await q(`insert into app_workspace_role_permissions(role_id, permission_key, scope) values($1,'clients.view',$2)`, [basic, kept]);
  await save('app_access_save', 'member_save', { user_id: U.nora, role_ids: [await role('agent')] });
});

await test('leave begins with both open, and ends with both open: the call and the reply are always with one person, who keeps them', async () => {
  for (const cover of ['salma', null]) for (const first of ['duty_tick', 'response_tick']) {
    const phone = newPhone(), next = cover ?? 'yusuf', second = first === 'duty_tick' ? 'response_tick' : 'duty_tick', where = `cover: ${cover}, ${first} first`;
    // The two clocks run apart, in any order: one minute later both agree.
    const minute = async () => { for (const tick of [first, second, first, second]) await scalar(`select app_private.${tick}(now())`); };
    at('2026-12-14T18:00');
    await write(phone);
    assert.deepEqual((await state(phone)).who, { customer: 'nora', call: 'nora', reply: 'nora' });
    await leave('nora', '2026-12-14T18:20', '2026-12-15T12:00', cover);
    at('2026-12-14T18:21');
    await minute();
    assert.deepEqual((await state(phone)).who, { customer: 'nora', call: next, reply: next }, `leave begins, ${where}`);
    assert.deepEqual((await told(phone)).filter((x) => x.kind === 'duty_whatsapp').map((x) => x.who), ['nora', next], where);
    // Nora is back on her own shift; the person who has them is off shift by now.
    at('2026-12-15T16:30');
    await minute();
    assert.deepEqual((await state(phone)).who, { customer: 'nora', call: next, reply: next }, `leave ends, ${where}`);
    await write(phone);
    await minute();
    assert.deepEqual((await state(phone)).who, { customer: 'nora', call: next, reply: next }, 'the next message changes nothing');
    await back();
  }
  at('2026-12-14T18:00');
});

await test('the cover goes on leave too: both go to the person on duty, or back to the owner when she is here', async () => {
  for (const [ownerBack, next] of [[false, 'yusuf'], [true, 'nora']]) {
    const phone = newPhone();
    at('2026-12-14T18:00');
    await leave('nora', '2026-12-14T00:00', ownerBack ? '2026-12-14T19:00' : '2026-12-16T00:00', 'salma');
    await write(phone);
    assert.deepEqual((await state(phone)).who, { customer: 'nora', call: 'salma', reply: 'salma' });
    await leave('salma', '2026-12-14T19:30', '2026-12-16T00:00');
    at('2026-12-14T19:31');
    await ticks(); await ticks();
    assert.deepEqual((await state(phone)).who, { customer: 'nora', call: next, reply: next }, `owner back: ${ownerBack}`);
    await back();
  }
  at('2026-12-14T18:00');
});

await test('the cover made the call, the reply is still open: it stays with the cover', async () => {
  const phone = newPhone();
  await leave('nora', '2026-12-14T00:00', '2026-12-14T19:00', 'salma');
  await write(phone);
  await q(`update records set data=data||'{"followup_status":"cancelled"}' where id=$1`, [(await state(phone)).call.id]);
  at('2026-12-14T19:10');
  await ticks();
  assert.equal((await state(phone)).who.reply, 'salma');
  await back();
  at('2026-12-14T18:00');
});

await test('on leave, a customer without an open first call goes to the cover too, who may open that one conversation (20261214220000)', async () => {
  const phone = newPhone();
  await write(phone);
  const { call } = await state(phone);
  await q(`update records set data=data||'{"followup_status":"cancelled"}' where id=$1`, [call.id]);
  await leave('nora', '2026-12-14T00:00', '2026-12-15T00:00', 'salma');
  await ticks();
  assert.equal((await state(phone)).who.reply, 'salma');
  await back();
});

await test('the next shift is the first one after the leave', async () => {
  assert.equal(new Date(await scalar('select app_private.next_shift_of($1, now())', [U.nora])).toISOString(), riyadh('2026-12-15T16:00'));
  await leave('nora', '2026-12-15T00:00', '2026-12-16T00:00');
  assert.equal(new Date(await scalar('select app_private.next_shift_of($1, now())', [U.nora])).toISOString(), riyadh('2026-12-22T16:00'));
  await back();
  assert.equal(await scalar('select app_private.next_shift_of($1, now())', [U.yusuf]), null, 'on shift now');
});

await test('no shift is known: the customer is still the owner’s, with the team’s usual deadline', async () => {
  await leave('nora', '2026-12-15T00:00', '2027-03-01T00:00');
  assert.equal(await scalar('select app_private.next_shift_of($1, now())', [U.nora]), null, 'nothing within 31 days');
  const phone = newPhone();
  await write(phone);
  const s = await state(phone), usual = (await q(`select * from app_private.sr_due($1, app_private.sr_rule($1,'new_lead_first_call'), $2)`, [SALES, s.call.data.service_arrived_at]))[0];
  assert.deepEqual(s.who, { customer: 'nora', call: 'nora', reply: 'nora' });
  assert.equal(new Date(s.call.data.service_due_at).toISOString(), new Date(usual.due_at).toISOString());
  await back();
});

await test('two messages are one customer and one first call; another person’s customer stays theirs', async () => {
  const phone = newPhone();
  await write(phone); await write(phone, { webhook: false }); await write(phone);
  const s = await state(phone);
  assert.deepEqual(s.who, { customer: 'nora', call: 'nora', reply: 'nora' });
  assert.equal(await scalar(`select count(*)::int from records r join models m on m.id=r.model_id where m.name='clients' and r.data->>'phone_number'=$1`, [phone]), 1);
  assert.equal(await scalar(`select count(*)::int from records where data->>'client_phone'=$1 and data->>'sales_event_key' like 'initial:%'`, [phone]), 1);
  const other = newPhone();
  await write(other, { line: SHARED });
  const before = (await state(other)).who.customer;
  await write(other);
  const after = await state(other);
  assert.equal(after.who.customer, before);
  assert.equal(after.client.creation_line, undefined);
  assert.equal(after.who.reply, before, 'the client’s own employee answers on every line (20261216120000)');
});

await test('a shared line, a missed call and a later task are as before: the person on duty', async () => {
  const phone = newPhone();
  await write(phone, { line: SHARED });
  const s = await state(phone);
  assert.deepEqual(s.who, { customer: 'yusuf', call: 'yusuf', reply: 'yusuf' });
  assert.match((await told(phone)).at(0).en, /^Reply on the official WhatsApp by \d\d:\d\d\.$/);
  const caller = newPhone();
  await scalar(`select app_private.sales_intake('call:x','missed_call',$1)`, [JSON.stringify({ phone: caller, at: new Date().toISOString(), call_id: uuid(8001) })]);
  assert.deepEqual((({ customer, call }) => ({ customer, call }))((await state(caller)).who), { customer: 'yusuf', call: 'yusuf' });
  // Nora's own customer: the first call is done, an ad brings a new one.
  const known = newPhone();
  await write(known);
  await q(`update records set data=data||'{"followup_status":"cancelled"}' where id=$1`, [(await state(known)).call.id]);
  assert.equal(await scalar('select app_private.line_first_caller($1, now())', [JSON.stringify({ client_id: await clientId(known), sales_event_key: 'ad_lead:x' })]), null);
});

await test('an error in the intake leaves no name behind for the next customer', async () => {
  await db.exec('BEGIN');
  await db.exec('SAVEPOINT a');
  await assert.rejects(q(`select app_private.line_intake('whatsapp:x','whatsapp','{"phone":"1"}',$1)`, [LINE]), /valid phone/);
  await db.exec('ROLLBACK TO a');
  assert.deepEqual((await q(`select coalesce(current_setting('alk.sales_line_client', true), '') a, coalesce(current_setting('alk.sales_assign_to', true), '') b`))[0], { a: '', b: '' });
  await db.exec('COMMIT');
});

// ---------------------------------------------------------------- the WhatsApp assistant (Officer: AI agents)
await test('the assistant answers a new customer on an owned line: nothing the line rule writes drops its reply', async () => {
  const project = uuid(5001); // past the map trigger, which needs real PostGIS
  await quietly(`insert into records(id,model_id,data) select $1,id,'{"project_name":"Synthetic project"}' from models where name='all_projects'`, [project]);
  await quietly(`insert into app_wa_agent_projects(project_id, enabled) values($1, true) on conflict (project_id) do update set enabled = true`, [project]);
  await q(`update app_wa_agent_policy set runtime_enabled=true, config = config || '{"mode":"on","schedule_mode":"always","start_hour":0,"end_hour":24,"work_days":[1,2,3,4,5,6,7]}'`);
  const phone = newPhone(), chats = await scalar(`select id from models where name='chats'`);
  const { id, chat } = await write(phone, { webhook: true });
  const cid = await clientId(phone);
  await q('insert into records(id,model_id,data) values($1,$2,$3)', [chat, chats, JSON.stringify({ wid: `${phone}@c.us`, phone: `+${phone}`, client_link: cid, device_id: LINE })]);
  const queued = await scalar('select app_private.wa_agent_enqueue($1,$2)', [LINE, id]);
  assert.equal(queued.queued, true, JSON.stringify(queued));
  await q(`update app_wa_agent_jobs set run_after = now() - interval '1 second' where id=$1`, [queued.job_id]);
  const job = await scalar('select app_private.wa_agent_claim()');
  assert.equal(job?.id, queued.job_id, 'the job runs');
  const fp = await scalar('select app_private.wa_agent_client_fp($1)', [cid]);
  await q('update app_wa_agent_jobs set client_fp=$2 where id=$1', [job.id, fp]);
  await drain(); await ticks(); at('2026-12-14T18:03'); await ticks();
  assert.equal(await scalar('select app_private.wa_agent_client_changed(j, $2) from app_wa_agent_jobs j where j.id=$1', [job.id, cid]), false, 'the reply is not dropped');
  assert.deepEqual((await state(phone)).who, { customer: 'nora', call: 'nora', reply: 'nora' });
});

await test('who gets a hand-over on the line: the owner on or off shift, the cover, the person on duty; nobody in particular otherwise', async () => {
  const phone = newPhone();
  await write(phone);
  const cid = await clientId(phone), person = async (line = LINE) => name(await scalar('select app_private.line_handover_person($1,$2)', [line, cid]));
  at('2026-12-14T18:00');
  assert.equal(await person(), 'nora', 'off shift');
  at('2026-12-15T17:00');
  assert.equal(await person(), 'nora', 'on shift');
  await leave('nora', '2026-12-15T00:00', '2026-12-16T00:00', 'salma');
  assert.equal(await person(), 'salma', 'her cover');
  await leave('salma', '2026-12-15T00:00', '2026-12-16T00:00');
  assert.equal(await person(), 'yusuf', 'the cover is away too: the person on duty');
  await back();
  at('2026-12-14T18:00'); // Yusuf alone is on duty
  await leave('nora', '2026-12-14T00:00', '2026-12-16T00:00');
  assert.equal(await person(), 'yusuf', 'no cover');
  await back();
  await member('nora', 'removed');
  assert.equal(await person(), null, 'gone');
  await member('nora', 'active');
  assert.equal(await person(SHARED), null, 'a shared line');
});

await test('nobody signed in may call any of it, and the webhook’s door keeps its rights', async () => {
  const open = await q(`select p.proname from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='app_private' and p.proname ~ '^(line_(customer_owner|stand_in|available|first_caller|call_holder|reply_holder|reply_moves_to|handover_person|first_call_due|response_due|calls_handed_on|intake|of_event)|next_shift_of)$'
    and (has_function_privilege('authenticated', p.oid, 'execute') or has_function_privilege('anon', p.oid, 'execute'))`);
  assert.deepEqual(open, []);
  for (const who of ['anon', 'authenticated']) assert.equal(await scalar(`select has_function_privilege($1, 'public.app_sales_intake(text,text,jsonb)', 'execute')`, [who]), false);
  assert.equal(await scalar(`select has_function_privilege('service_role', 'public.app_sales_intake(text,text,jsonb)', 'execute')`), true);
});

console.log(`\n${passed} line owner database checks passed. Every migration, embedded PostgreSQL, synthetic data only; nothing is sent.`);
await db.close();

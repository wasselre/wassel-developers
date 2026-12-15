// Local PGlite checks for 20261214220000 (owner, 13 Dec 2026): whoever holds an open reply may read and answer that one
// conversation, until it is closed or handed on, and 30 minutes after their own answer; and nothing else of the client.
// No read rule changes, so every door that asks for the conversation's record is tried here and must stay shut.
// On every migration of the repository, read as the signed-in person through the real row rules. Synthetic data only;
// nothing is sent. Run with: node scripts/test-open-reply-access-database.mjs
import assert from 'node:assert/strict';

const RealDate = globalThis.Date;
let shift = 0;
globalThis.Date = class Date extends RealDate {
  constructor(...args) { if (args.length) super(...args); else super(RealDate.now() + shift); }
  static now() { return RealDate.now() + shift; }
};
const at = (local) => { shift = RealDate.parse(`${local}:00+03:00`) - RealDate.now(); };
at('2026-12-14T09:00');
const { allMigrationsDatabase } = await import('./lib/all-migrations-database.mjs');
const db = await allMigrationsDatabase();

const q = async (sql, args = []) => (await db.query(sql, args)).rows;
const scalar = async (sql, args = []) => Object.values((await q(sql, args))[0] ?? { v: null })[0];
const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const U = { owner: uuid(1), manager: uuid(2), yusuf: uuid(4), nora: uuid(5), salma: uuid(7), outsider: uuid(8) };
const name = (id) => Object.entries(U).find(([, value]) => value === id)?.[0] ?? null;
const reset = () => db.exec(`RESET ROLE; SELECT set_config('test.auth_uid','',false)`);
/** As this person, through the row rules a browser meets. */
const as = async (who, body) => { await db.exec(`SET ROLE authenticated; SELECT set_config('test.auth_uid','${U[who]}',false)`); try { return await body(); } finally { await reset(); } };
const quietly = async (sql, args) => { await db.exec('SET session_replication_role = replica'); try { await q(sql, args); } finally { await db.exec('SET session_replication_role = origin'); } };
for (const [who, id] of Object.entries(U)) {
  await q('insert into auth.users(id,email) values($1,$2)', [id, `${who}@example.test`]);
  await quietly('insert into users(id,name_ar,name_en,email,auth_uid,is_active,profile_id) values($1,$2,$2,$3,$1,true,(select id from profiles limit 1)) on conflict (id) do nothing', [id, who, `${who}@example.test`]);
}
await q('insert into app_system_owners(user_id) values($1) on conflict do nothing', [U.owner]);
const SALES = await scalar(`select id from app_workspaces where kind='sales'`);
const role = (key) => scalar('select id from app_workspace_roles where workspace_id=$1 and key=$2', [SALES, key]);
const save = (fn, action, payload) => as('owner', () => scalar(`select public.${fn}($1,$2,$3)`, [SALES, action, JSON.stringify(payload)]));
await save('app_access_save', 'member_save', { user_id: U.manager, role_ids: [await role('manager')] });
for (const who of ['yusuf', 'nora', 'salma']) await save('app_access_save', 'member_save', { user_id: U[who], role_ids: [await role('agent')] });
// Yusuf alone works on Monday evening; Salma on Tuesday.
for (const [who, days] of [['nora', [0, 1, 2, 3, 4, 5, 6]], ['salma', [0, 1, 3, 4, 5, 6]]]) await save('app_coverage_save', 'member_schedule_save', { user_id: U[who], mode: 'off', days, start_time: '00:00', end_time: '24:00' });
await save('app_coverage_save', 'member_schedule_save', { user_id: U.yusuf, mode: 'off', days: [2], start_time: '00:00', end_time: '24:00' });
await q(`update app_workspaces set settings = jsonb_set(settings, '{capture}', jsonb_build_object('enabled', true, 'since', '2026-01-01T00:00:00Z'::text)) where id=$1`, [SALES]);
const SHARED = 'app_shared', LINE = 'app_line';
await q(`insert into app_whatsapp_connections(session_name, expected_phone, purpose, label_ar, label_en, pairing_enabled, paired_phone, inbound_enabled) values
  ($1,'+966' || '500000098','sales','مشترك','Shared',true,'+966' || '500000098',true), ($2,'+966' || '500000099','sales','خط نورة','Nora line',true,'+966' || '500000099',true)`, [SHARED, LINE]);
await q('update app_whatsapp_connections set owner_user_id=$1 where session_name=$2', [U.nora, LINE]);
const M = Object.fromEntries((await q(`select name, id from models where name in ('clients','chats','followups','phone_calls','visits')`)).map((r) => [r.name, r.id]));

let n = 0;
const drain = async () => { for (let i = 0; i < 40; i += 1) { const r = await scalar('select app_private.capture_drain_one()'); assert.notEqual(r, 'failed'); if (r === 'empty') return; } };
const say = async (c, flow, { line = SHARED, by = null, source = null } = {}) => {
  n += 1;
  await q(`insert into chat_messages(id,chat_wid,conversation_record_id,device_id,flow,kind,body,from_phone,to_phone,date,send_source,meta) values($1,$2,$3,$4,$5,'text',$6,$7,$8,now(),$9,$10)`,
    [`${flow === 'out'}_${c.phone}@c.us_M${n}`, `${c.phone}@c.us`, c.chat, line, flow, `Synthetic ${n}`, flow === 'in' ? `+${c.phone}` : null, flow === 'out' ? `+${c.phone}` : null, source, JSON.stringify(by ? { sent_by: U[by] } : {})]);
  await drain();
};
/** Nora's client, known for long: a conversation with old messages, a call, a visit, no open task. */
const known = async (extra = {}) => {
  n += 1;
  const c = { id: uuid(60000 + n), chat: uuid(70000 + n), phone: `966512${String(n).padStart(6, '0')}`, call: uuid(80000 + n) };
  await quietly('insert into records(id,model_id,data) values($1,$2,$3)', [c.id, M.clients, JSON.stringify({ client_name: 'Synthetic client', phone_number: c.phone, client_owner: U.nora, ...extra })]);
  await quietly('insert into records(id,model_id,data) values($1,$2,$3)', [c.chat, M.chats, JSON.stringify({ wid: `${c.phone}@c.us`, phone: `+${c.phone}`, client_link: c.id, device_id: SHARED, status: 'active' })]);
  await quietly('insert into records(id,model_id,data) values($1,$2,$3)', [c.call, M.phone_calls, JSON.stringify({ client_link: c.id })]);
  await quietly(`insert into chat_messages(id,chat_wid,conversation_record_id,device_id,flow,kind,body,date) values($1,$2,$3,$4,'in','text','Synthetic old',now() - interval '90 days')`, [`old_${c.phone}`, `${c.phone}@c.us`, c.chat, SHARED]);
  return c;
};
const reply = async (c) => (await q('select * from app_response_obligations where customer_phone=$1 order by created_at desc limit 1', [c.phone]))[0];
/** What the browser's own reads show of the client: for somebody with only an open reply, nothing at all. */
const rows = (who, c) => as(who, async () => [
  (await q('select id from records where id=$1', [c.chat])).length, (await q('select id from chat_messages where chat_wid=$1', [`${c.phone}@c.us`])).length,
  (await q('select id from records where id=$1', [c.id])).length, (await q('select id from records where id=$1', [c.call])).length]);
const NONE = [0, 0, 0, 0];
const access = (who, c, opened = false) => as(who, () => scalar('select public.app_open_reply_access($1,$2)', [c.chat, opened]));
const read = (who, c, before = null, id = null) => as(who, () => scalar('select public.app_open_reply_messages($1,$2,$3)', [c.chat, before, id]));
const file = (who, name) => as(who, () => scalar('select public.app_open_reply_file($1)', [name]));
/** How many messages the reply's window shows this person. */
const shown = async (who, c) => (await read(who, c)).messages?.length ?? 0;

let passed = 0;
const test = async (label, body) => { try { await body(); passed += 1; console.log('ok', label); } catch (e) { console.error('FAIL', label); console.error(e.message, e.where ?? ''); process.exit(1); } };
at('2026-12-14T18:00');

await test('the holder reads the whole conversation, older messages too, and nothing else of the client; nobody else gains anything', async () => {
  const c = await known(), other = await known();
  assert.equal((await access('yusuf', c)).access, 'none', 'before');
  await say(c, 'in');
  assert.equal(name((await reply(c)).assigned_user_id), 'yusuf');
  const got = await read('yusuf', c);
  assert.deepEqual(got.messages.map((m) => m.body?.slice(0, 9)), ['Synthetic', 'Synthetic']);
  assert.ok(Date.parse(got.messages[0].date) < Date.now() - 80 * 86_400_000, 'the old one comes first');
  assert.deepEqual([got.has_more, got.stopped_at, got.until], [false, null, null]);
  assert.ok(Date.parse(got.last_in_at) > Date.now() - 60_000);
  assert.deepEqual(await rows('yusuf', c), NONE, 'the browser’s own reads still show nothing');
  for (const who of ['salma', 'outsider']) { assert.equal((await access(who, c)).access, 'none'); assert.equal(await shown(who, c), 0); }
  assert.equal(await shown('yusuf', other), 0, 'only that one conversation');
  assert.deepEqual(await access('yusuf', c), { access: 'open_reply', reply_id: (await reply(c)).id, line: SHARED, wid: `${c.phone}@c.us`, phone: `+${c.phone}`, can_send: true, official: false,
    until: null, line_name_ar: 'مشترك', line_name_en: 'Shared', owner_name_ar: 'nora', owner_name_en: 'nora' });
  assert.deepEqual(await access('nora', c), { access: 'normal' });
  assert.deepEqual(await access('manager', c), { access: 'normal' });
  assert.deepEqual(await rows('nora', c), [1, 2, 1, 1], 'the client’s owner, as before');
  assert.deepEqual(await rows('manager', c), [1, 2, 1, 1]);
});

await test('only messages on Sales lines: not another department’s, though it is the same number', async () => {
  const c = await known();
  await say(c, 'in');
  await quietly(`insert into chat_messages(id,chat_wid,conversation_record_id,device_id,flow,kind,body,date,media_file_id) values($1,$2,$3,'app_pm','in','image','Synthetic other',now(),'pm-file')`, [`pm_${c.phone}`, `${c.phone}@c.us`, c.chat]);
  assert.equal(await shown('yusuf', c), 2);
  assert.equal(await file('yusuf', 'pm-file'), null);
});

await test('a picture in the conversation opens, another conversation’s doesn’t, and not for a colleague', async () => {
  const c = await known(), other = await known();
  await say(c, 'in');
  for (const [x, f] of [[c, 'file-own'], [other, 'file-other']]) await quietly(`insert into chat_messages(id,chat_wid,conversation_record_id,device_id,flow,kind,media_mime,date,media_file_id) values($1,$2,$3,$4,'in','image','image/jpeg',now() - interval '1 day',$5)`, [`pic_${x.phone}`, `${x.phone}@c.us`, x.chat, SHARED, f]);
  assert.deepEqual(await file('yusuf', 'file-own'), { device_id: SHARED, media_mime: 'image/jpeg' });
  assert.equal(await file('yusuf', 'file-other'), null);
  for (const who of ['salma', 'nora', 'outsider']) assert.equal(await file(who, 'file-own'), null, who);
  await q('update app_response_obligations set assigned_user_id=$2 where id=$1', [(await reply(c)).id, U.salma]);
  assert.equal(await file('yusuf', 'file-own'), null, 'handed on');
});

await test('older messages come fifty at a time, each once', async () => {
  const c = await known();
  await quietly(`insert into chat_messages(id,chat_wid,conversation_record_id,device_id,flow,kind,body,date) select 'many_'||$1::text||'_'||lpad(g::text,3,'0'),$2,$3,$4,'in','text','Synthetic',date_trunc('hour', now()) - interval '1 day' - make_interval(mins => g / 3) from generate_series(1,120) g`, [c.phone, `${c.phone}@c.us`, c.chat, SHARED]);
  await say(c, 'in');
  const seen = []; let page = await read('yusuf', c);
  for (;;) { seen.unshift(...page.messages.map((m) => m.id)); if (!page.has_more) break; page = await read('yusuf', c, page.messages[0].date, page.messages[0].id); }
  assert.equal(seen.length, 122); assert.equal(new Set(seen).size, 122);
});

/** The WhatsApp workspace's role that follows a Sales role (20261218400000), with that role's members; made when missing. */
const agentTwin = async (salesRole) => {
  const wa = await scalar("select id from app_workspaces where kind='whatsapp'");
  let twin = await scalar('select id from app_workspace_roles where workspace_id=$1 and follows_role_id=$2', [wa, salesRole]);
  if (!twin) twin = await scalar("insert into app_workspace_roles(workspace_id, key, name_en, name_ar, follows_role_id) values($1,'agent','Agent','مندوب',$2) returning id", [wa, salesRole]);
  await q(`insert into app_workspace_members(workspace_id, user_id, status) select $1, m.user_id, m.status from app_workspace_members m
    join app_workspace_member_roles mr on mr.member_id = m.id where mr.role_id = $2 on conflict (workspace_id, user_id) do nothing`, [wa, salesRole]);
  await q(`insert into app_workspace_member_roles(member_id, role_id) select w.id, $3 from app_workspace_members w
    join app_workspace_members m on m.user_id = w.user_id join app_workspace_member_roles mr on mr.member_id = m.id and mr.role_id = $2
    where w.workspace_id = $1 on conflict do nothing`, [wa, salesRole, twin]);
  return twin;
};

await test('every door that asks for the conversation’s record stays shut: stop, undo, tags, flow, broadcast, files, status, link, the client', async () => {
  for (const linked of [true, false]) {
    const c = await known(); const wid = `${c.phone}@c.us`;
    await say(c, 'in');
    if (!linked) await quietly(`update records set data = data || '{"client_link":null}'::jsonb where id=$1`, [c.chat]);
    assert.equal((await access('yusuf', c)).access, 'open_reply');
    const tag = uuid(300 + n), flow = uuid(400 + n), run = uuid(500 + n), cast = uuid(600 + n);
    await quietly(`insert into app_whatsapp_tags(id,key,label_ar,label_en,color) values($1,$2,'وسم','Tag','#112233')`, [tag, `tag_${n}`]);
    await quietly(`insert into app_whatsapp_flows(id,name_ar,name_en,status,sessions,triggers,graph) values($1,'مسار','Flow','active','{}','[]','{}')`, [flow]);
    await quietly(`insert into app_whatsapp_flow_runs(id,flow_id,flow_version,session_name,chat_wid,chat_record_id,trigger,status,state) values($1,$2,1,$3,$4,$5,'keyword','running','{}')`, [run, flow, SHARED, wid, c.chat]);
    await quietly(`insert into app_whatsapp_broadcasts(id,name,session_name,template_name,template_language,params,audience,status) values($1,'x',$2,'x','ar','[]','{}','draft')`, [cast, SHARED]);
    // Every key a salesperson may ever be given, so only the conversation itself is in question. Since 20261218400000
    // the broadcast and flow keys are the WhatsApp workspace's, on the twin that follows the Sales agent role there.
    const agent = await role('agent'), twin = await agentTwin(agent);
    const give = (id, keys) => q(`insert into app_workspace_role_permissions(role_id, permission_key, scope) select $1, k, 'all' from unnest($2::text[]) k where not exists (select 1 from app_workspace_role_permissions x where x.role_id=$1 and x.permission_key=k) returning role_id, permission_key`, [id, keys]);
    const added = [...await give(agent, ['conversations.tag', 'conversations.send']),
      ...await give(twin, ['whatsapp.broadcasts.send', 'whatsapp.broadcasts.view', 'whatsapp.automations.view']),
      // The WhatsApp inbox key (20261225300000) opens client chats by itself at the role's scope. At «own» it opens none
      // of these customers' (Yusuf owns none of them), so the doors below must stay shut with it as well (issue #75).
      ...await q(`insert into app_workspace_role_permissions(role_id, permission_key, scope) select $1, 'whatsapp.inbox.view', 'own'
        where not exists (select 1 from app_workspace_role_permissions x where x.role_id=$1 and x.permission_key='whatsapp.inbox.view')
        returning role_id, permission_key`, [twin])];
    // The functions still ask for the old names; they must reach Yusuf, or the doors below would prove nothing.
    await db.exec(`SELECT set_config('test.auth_uid','${U.yusuf}',false)`);
    try {
      for (const old of ['broadcasts.send', 'broadcasts.view', 'automations.view']) assert.equal(await scalar(`select app_private.has('sales',$1)`, [old]), true, `Yusuf holds ${old} through the WhatsApp workspace`);
      assert.equal(await scalar('select app_private.wa_inbox_scope()'), 'own', 'Yusuf holds the inbox key at «own»');
    } finally { await reset(); }
    const zero = (sql, args) => as('yusuf', async () => { const r = await q(sql, args); assert.equal(r.length, 0, sql.slice(0, 80)); });
    const shut = (sql, args) => assert.rejects(as('yusuf', () => q(sql, args)), undefined, sql.slice(0, 80));
    const stop = `insert into app_whatsapp_opt_outs(chat_wid, chat_record_id, source, recorded_by) values($1,$2,'person',$3)`;
    await shut(stop, [wid, c.chat, U.yusuf]);
    await quietly(`insert into app_whatsapp_opt_outs(chat_wid, chat_record_id, source) values($1,$2,'keyword')`, [wid, c.chat]);
    await assert.rejects(as('yusuf', () => q('select public.app_wa_opt_back_staff($1)', [wid])), /access denied/, `undo of a stop, ${linked ? 'with' : 'without'} a client`);
    assert.equal((await q('select 1 from app_whatsapp_opt_outs where chat_wid=$1', [wid])).length, 1, 'the stop stands');
    assert.ok((await read('yusuf', c)).stopped_at, 'the window says the customer stopped');
    await shut('insert into app_whatsapp_chat_tags(chat_record_id, tag_id, chat_wid, added_by) values($1,$2,$3,$4)', [c.chat, tag, wid, U.yusuf]);
    await shut('select public.app_whatsapp_chat_tag_set($1,$2,true)', [c.chat, tag]);
    await quietly('insert into app_whatsapp_chat_tags(chat_record_id, tag_id, chat_wid) values($1,$2,$3)', [c.chat, tag, wid]);
    await zero('delete from app_whatsapp_chat_tags where chat_record_id=$1 returning 1', [c.chat]);
    await zero(`update app_whatsapp_flow_runs set status='stopped' where id=$1 returning 1`, [run]);
    await zero('select * from app_whatsapp_flow_runs where id=$1', [run]);
    await shut('select public.app_whatsapp_flow_run_stop($1)', [run]);
    await shut(`insert into app_whatsapp_broadcast_recipients(broadcast_id, chat_wid, chat_record_id, status) values($1,$2,$3,'pending')`, [cast, wid, c.chat]);
    const chat = (await q('select data, version from records where id=$1', [c.chat]))[0], client = (await q('select data, version from records where id=$1', [c.id]))[0];
    for (const change of [{ status: 'archived' }, { client_link: uuid(60001) }]) await shut('select public.record_save($1,$2,$3,$4,$5)', [M.chats, c.chat, JSON.stringify({ ...chat.data, ...change }), null, chat.version]);
    await zero(`update records set data = data || '{"status":"archived"}' where id=$1 returning id`, [c.chat]);
    await shut('select public.record_save($1,$2,$3,$4,$5)', [M.clients, c.id, JSON.stringify({ ...client.data, client_owner: U.yusuf }), null, client.version]);
    assert.deepEqual(await rows('yusuf', c), NONE);
    // The same doors stay open for the client’s owner (the undo without a client is closed to them by another migration).
    if (linked) {
      await as('nora', async () => { await q('select public.app_whatsapp_chat_tag_set($1,$2,false)', [c.chat, tag]); await q('select public.app_whatsapp_flow_run_stop($1)', [run]); await q('select public.app_wa_opt_back_staff($1)', [wid]); });
      assert.equal((await q('select status from app_whatsapp_flow_runs where id=$1', [run]))[0].status, 'stopped');
    }
    for (const a of added) await q('delete from app_workspace_role_permissions where role_id=$1 and permission_key=$2', [a.role_id, a.permission_key]);
  }
});

await test('no table lets the holder see or change one row more than before: every table the app may read is compared', async () => {
  const c = await known();
  const tables = (await q(`select c.relname t from pg_class c join pg_namespace s on s.oid=c.relnamespace where s.nspname='public' and c.relkind in ('r','p') and has_table_privilege('authenticated',c.oid,'select') order by 1`)).map((r) => r.t);
  const count = () => as('yusuf', async () => Object.fromEntries(await Promise.all(tables.map(async (t) => [t, await scalar(`select count(*)::int from public."${t}"`).catch(() => 'no')]))));
  const before = await count();
  await say(c, 'in');
  assert.equal((await access('yusuf', c, true)).access, 'open_reply');
  const after = await count();
  // The reply itself and its notice are theirs, as before this change.
  const more = tables.filter((t) => before[t] !== after[t] && !['app_response_obligations', 'app_contacts', 'notifications'].includes(t));
  assert.deepEqual(more, []);
  assert.ok(tables.length > 60, `${tables.length} tables compared`);
});

await test('it ends at once when the reply is closed another way or handed on', async () => {
  const open = async () => { const c = await known(); await say(c, 'in'); assert.equal(await shown('yusuf', c), 2); return c; };
  const gone = async (c, why) => { assert.equal((await access('yusuf', c)).access, 'none', why); assert.deepEqual(await read('yusuf', c), { access: 'none' }, why); };
  const closed = await open();
  await db.exec('GRANT EXECUTE ON FUNCTION app_private.response_no_reply(uuid,text,text) TO authenticated; GRANT USAGE ON SCHEMA app_private TO authenticated');
  await as('yusuf', async () => scalar(`select app_private.response_no_reply($1,'duplicate',null)`, [(await reply(closed)).id]));
  await gone(closed, 'no reply needed');
  const called = await open();
  await scalar(`select app_private.response_satisfy($1,$2,null,now(),$3,'yusuf','answered_call',null)`, [SALES, called.phone, U.yusuf]);
  await gone(called, 'an answered call');
  const handed = await open();
  await q('update app_response_obligations set assigned_user_id=$2 where id=$1', [(await reply(handed)).id, U.salma]);
  await gone(handed, 'handed on');
  assert.equal(await shown('salma', handed), 2, 'and the next person has it');
  const late = await open();
  at('2026-12-14T18:40');
  await scalar('select app_private.response_tick(now())');
  assert.equal((await reply(late)).status, 'late_open');
  assert.equal(await shown('yusuf', late), 2, 'late is still open');
  at('2026-12-14T18:00');
});

await test('after their own answer, 30 more minutes; after a colleague’s, none', async () => {
  const c = await known(), d = await known();
  await say(c, 'in'); await say(d, 'in');
  await say(c, 'out', { by: 'yusuf', source: 'composer' });
  await say(d, 'out', { by: 'nora', source: 'composer' });
  assert.match((await reply(c)).status, /responded/);
  assert.equal(await shown('yusuf', c), 3);
  const a = await access('yusuf', c);
  assert.equal(a.access, 'open_reply');
  assert.equal(Math.round((Date.parse(a.until) - Date.now()) / 60_000), 30);
  assert.equal(await shown('yusuf', d), 0, 'Nora answered it');
  at('2026-12-14T18:29');
  assert.equal(await shown('yusuf', c), 3);
  at('2026-12-14T18:31');
  assert.equal((await access('yusuf', c)).access, 'none');
  assert.equal(await shown('yusuf', c), 0);
  at('2026-12-14T18:00');
});

await test('opening it is written on the reply once, with who and when; a normal opening is not', async () => {
  const c = await known();
  await say(c, 'in');
  await access('yusuf', c, true); await access('yusuf', c, true); await access('nora', c, true);
  const opened = (await reply(c)).events.filter((e) => e.event === 'opened_conversation');
  assert.deepEqual(opened.map((e) => [name(e.by), e.rule]), [['yusuf', 'open_reply_access']]);
  assert.ok(Date.parse(opened[0].at) > 0);
});

await test('somebody removed from Sales, or without the key to conversations, gains nothing from a reply in their name', async () => {
  const c = await known();
  await say(c, 'in');
  await save('app_access_save', 'member_save', { user_id: U.outsider, role_ids: [await role('agent')] });
  await q(`update app_workspace_members set status='removed' where user_id=$1`, [U.outsider]);
  await q('update app_response_obligations set assigned_user_id=$2 where id=$1', [(await reply(c)).id, U.outsider]);
  assert.equal(await shown('outsider', c), 0);
  await q('update app_response_obligations set assigned_user_id=$2 where id=$1', [(await reply(c)).id, U.yusuf]);
  const without = async (key, body) => {
    const taken = await q(`delete from app_workspace_role_permissions where permission_key=$2 and role_id in (select id from app_workspace_roles where workspace_id=$1 and key in ('agent','member')) returning role_id, scope`, [SALES, key]);
    await body();
    for (const t of taken) await q('insert into app_workspace_role_permissions(role_id, permission_key, scope) values($1,$2,$3)', [t.role_id, key, t.scope]);
  };
  await without('conversations.view', async () => assert.equal(await shown('yusuf', c), 0));
  await without('conversations.send', async () => assert.equal((await access('yusuf', c)).can_send, false, 'reads, cannot send'));
  assert.equal(await shown('yusuf', c), 2);
  await db.exec('SET ROLE anon');
  for (const sql of ['select public.app_open_reply_access($1)', 'select public.app_open_reply_messages($1)', 'select public.app_open_reply_file($1::text)']) await assert.rejects(q(sql, [c.chat]), /permission denied/);
  await reset();
});

await test('a person’s own line, the owner on leave: a known customer’s reply goes to the cover or the person on duty, who can open it', async () => {
  for (const [cover, next] of [['salma', 'salma'], [null, 'yusuf']]) {
    const c = await known();
    await say(c, 'in', { line: LINE });
    assert.equal(name((await reply(c)).assigned_user_id), 'nora');
    await q(`insert into app_member_absences(workspace_id,user_id,starts_at,ends_at,cover_user_id) values($1,$2,now() - interval '1 hour',now() + interval '1 day',$3)`, [SALES, U.nora, cover && U[cover]]);
    await scalar('select app_private.response_tick(now())');
    assert.equal(name((await reply(c)).assigned_user_id), next);
    assert.equal(await shown(next, c), 2);
    assert.deepEqual(await rows(next, c), NONE);
    assert.equal((await access(next, c)).line, LINE);
    assert.equal((await q('select data from records where id=$1', [c.id]))[0].data.client_owner, U.nora, 'the client stays hers');
    await q('delete from app_member_absences');
    await scalar('select app_private.response_tick(now())');
    assert.equal(name((await reply(c)).assigned_user_id), next, 'not handed back and forth');
  }
});

console.log(`\n${passed} open reply access checks passed. Every migration, embedded PostgreSQL, synthetic data only; nothing is sent.`);
await db.close();

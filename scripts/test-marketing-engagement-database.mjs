// Local PGlite checks for 20261220700000_marketing_engagement.sql (docs/marketing/engagement.md): comments and messages
// in one inbox, kept per client and per inbox scope; replies, hiding and AI readings recorded; a person sent to Sales
// through the Sales intake. On every migration of the repository. Synthetic data only: no environment files, remote
// database or provider calls.
//   node scripts/test-marketing-engagement-database.mjs
import assert from 'node:assert/strict';

const { allMigrationsDatabase } = await import('./lib/all-migrations-database.mjs');
const db = await allMigrationsDatabase();

const q = async (sql, args = []) => (await db.query(sql, args)).rows;
const scalar = async (sql, args = []) => Object.values((await q(sql, args))[0] ?? { v: null })[0];
const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const DEFAULT = 'a1000000-0000-4000-8000-000000000001';
const U = { owner: uuid(1), manager: uuid(2), agency: uuid(3), writer: uuid(4), lead: uuid(5), teammate: uuid(6), plain: uuid(7) };
const reset = () => db.exec(`RESET ROLE; SELECT set_config('test.auth_uid','',false)`);
const json = (a) => (a && typeof a === 'object' && !Array.isArray(a) ? JSON.stringify(a) : a);
const rpc = async (who, fn, ...args) => {
  await db.exec(`SELECT set_config('test.auth_uid','${U[who]}',false); SET ROLE authenticated`);
  try { return await scalar(`select public.${fn}(${args.map((_, i) => `$${i + 1}`).join(',')})`, args.map(json)); } finally { await reset(); }
};
/** The server's own steps: no signed-in person, the service role. */
const service = async (fn, ...args) => {
  await db.exec(`SET ROLE service_role`);
  try { return await scalar(`select public.${fn}(${args.map((_, i) => `$${i + 1}`).join(',')})`, args.map(json)); } finally { await reset(); }
};
const asApi = async (who, sql, args = []) => {
  await db.exec(`SELECT set_config('test.auth_uid','${U[who]}',false); SET ROLE authenticated`);
  try { return await q(sql, args.map(json)); } finally { await reset(); }
};
const refused = async (call, pattern, label) => {
  let error = null;
  try { await call(); } catch (e) { error = e; }
  assert.ok(error, `${label ?? pattern}: it was allowed`);
  assert.match(error.message, pattern, label);
};
let passed = 0;
const check = async (name, fn) => {
  try { await fn(); passed += 1; console.log('ok', name); }
  catch (e) { console.error('FAIL', name, '\n ', e.message, e.where ? `\n  where: ${e.where}` : ''); process.exitCode = 1; }
  finally { await reset(); }
};

// ---------------------------------------------------------------- people, roles, clients
for (const [who, id] of Object.entries(U)) {
  await q('insert into auth.users(id,email) values($1,$2)', [id, `${who}@example.test`]);
  await db.exec('SET session_replication_role = replica');
  await q('insert into users(id,name_ar,name_en,email,auth_uid,is_active,profile_id) values($1,$2,$2,$3,$1,true,(select id from profiles limit 1)) on conflict (id) do nothing', [id, who, `${who}@example.test`]);
  await db.exec('SET session_replication_role = origin');
}
await q('insert into app_system_owners(user_id) values($1) on conflict do nothing', [U.owner]);
const MKT = await scalar(`select id from app_workspaces where kind='marketing'`);
const role = (key) => scalar('select id from app_workspace_roles where workspace_id=$1 and key=$2', [MKT, key]);
// A role whose inbox reaches its team, made the way the owner would in Roles.
const TEAM_ROLE = await scalar(`insert into app_workspace_roles(workspace_id,key,name_en,name_ar,sort) values($1,'eng_team','Inbox team','فريق الوارد',50) returning id`, [MKT]);
await q(`insert into app_workspace_role_permissions(role_id,permission_key,scope) values ($1,'engagement.view','all'),($1,'engagement.inbox','team'),($1,'mkt_clients.view','all')`, [TEAM_ROLE]);
const OWN_ROLE = await scalar(`insert into app_workspace_roles(workspace_id,key,name_en,name_ar,sort) values($1,'eng_own','Inbox own','الوارد الخاص',51) returning id`, [MKT]);
await q(`insert into app_workspace_role_permissions(role_id,permission_key,scope) values ($1,'engagement.view','all'),($1,'engagement.inbox','own'),($1,'mkt_clients.view','all')`, [OWN_ROLE]);
for (const [who, roles] of [['manager', [await role('manager')]], ['agency', [await role('external_agency')]], ['writer', [await role('content_writer')]],
  ['lead', [TEAM_ROLE]], ['teammate', [OWN_ROLE]]]) {
  await rpc('owner', 'app_access_save', MKT, 'member_save', { user_id: U[who], role_ids: roles });
}
const TEAM = await scalar(`insert into app_workspace_teams(workspace_id,name_ar,name_en,leader_user_id) values($1,'فريق','Team',$2) returning id`, [MKT, U.lead]);
await q(`update app_workspace_members set team_id=$1 where workspace_id=$2 and user_id in ($3,$4)`, [TEAM, MKT, U.lead, U.teammate]);

await q(`insert into app_mkt_client_settings(agency_clients_open) values (true)`);
const A = (await rpc('manager', 'app_mkt_client_save', { name_ar: 'عميل أ', name_en: 'Client A' })).id;
const A_ID = await scalar('select id from app_mkt_identities where client_id=$1 and is_main', [A]);

const PROJECTS = await scalar(`select id from models where name='all_projects'`);
const project = async (n) => {
  const id = uuid(n);
  await db.exec('SET session_replication_role = replica');
  try { await q(`insert into records(id,model_id,data) values($1,$2,$3)`, [id, PROJECTS, JSON.stringify({ project_name: `Project ${n}` })]); }
  finally { await db.exec('SET session_replication_role = origin'); }
  return id;
};
const P1 = await project(901);
const connection = (client, identity, ext) => scalar(`insert into app_social_connections(platform,account_kind,external_id,display_name,mkt_client_id,mkt_identity_id)
  values('meta','page',$3,'Synthetic page',$1,$2) returning id`, [client, identity, ext]);
const COMPANY_PAGE = await connection(DEFAULT, 'a1000000-0000-4000-8000-000000000002', 'page-1');
const A_PAGE = await connection(A, A_ID, 'page-2');

const comment = (conn, thread, items, extra = {}) => service('app_mkt_eng_ingest', {
  platform: 'facebook', kind: 'comment', connection_id: conn, external_thread_id: thread, post_external_id: extra.post ?? null,
  person_external_id: `p-${thread}`, person_name: extra.name ?? 'محمد', person_handle: '@synthetic', items,
});
// Times around now: what arrived before a reply is in the past; what arrives after it, in the next minutes.
const at = (min) => new Date(Date.now() + (min < 4 ? min - 60 : min) * 60_000).toISOString();
const day = (offset) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
const PERIOD = { from: day(-7), to: day(7) };

// ---------------------------------------------------------------- checks
await check('nine keys, each its own, seeded to the people who work the accounts; the outside agency gets none', async () => {
  const keys = (await q(`select key from app_permission_catalog where key like 'engagement.%' order by key`)).map((r) => r.key);
  for (const k of ['engagement.view', 'engagement.inbox', 'engagement.reply', 'engagement.moderate', 'engagement.assign', 'engagement.close',
    'engagement.to_sales', 'engagement.analysis', 'engagement.analysis_run', 'engagement.settings']) assert.ok(keys.includes(k), k);
  assert.equal(await scalar(`select scoped from app_permission_catalog where key='engagement.inbox'`), true);
  const agencyKeys = (await q(`select permission_key from app_workspace_role_permissions where role_id=$1 and permission_key like 'engagement.%'`, [await role('external_agency')])).map((r) => r.permission_key);
  assert.deepEqual(agencyKeys.filter((k) => k !== 'engagement.view'), [], 'the external agency speaks for nobody');
  const manager = (await q(`select permission_key from app_workspace_role_permissions where role_id=$1 and permission_key like 'engagement.%'`, [await role('manager')])).map((r) => r.permission_key);
  for (const k of ['engagement.inbox', 'engagement.reply', 'engagement.to_sales', 'engagement.analysis']) assert.ok(manager.includes(k), `manager holds ${k}`);
});

let T1; let T2;
await check('a comment arrives once, on its account\'s client, and waits for a reply', async () => {
  const r1 = await comment(COMPANY_PAGE, 'c-1', [{ external_id: 'c-1', direction: 'in', body: 'كم السعر؟ رقمي ٠٥٥١٢٣٤٥٦٧', sent_at: at(1) }]);
  T1 = r1.thread_id;
  assert.equal(r1.added.length, 1);
  assert.equal(r1.client_id, DEFAULT);
  const again = await comment(COMPANY_PAGE, 'c-1', [{ external_id: 'c-1', direction: 'in', body: 'كم السعر؟ رقمي ٠٥٥١٢٣٤٥٦٧', sent_at: at(1) }]);
  assert.equal(again.added.length, 0, 'the same comment twice is kept once');
  const r2 = await comment(A_PAGE, 'c-2', [{ external_id: 'c-2', direction: 'in', body: 'مشروع رائع', sent_at: at(2) }]);
  T2 = r2.thread_id;
  assert.equal(r2.client_id, A);
  assert.equal(await scalar('select mkt_identity_id from app_mkt_eng_threads where id=$1', [T2]), A_ID);
  const inbox = await rpc('manager', 'app_mkt_eng_inbox', {});
  assert.equal(inbox.counts.needs_reply, 2);
  assert.equal(inbox.threads[0].id, T1, 'what waits longest comes first');
  assert.equal(inbox.threads[0].needs_reply, true);
  assert.equal((await rpc('manager', 'app_mkt_eng_inbox', { box: 'all' })).threads[0].id, T2, 'every conversation: newest first');
});

await check('people never read the tables; a signed-in caller cannot ingest', async () => {
  await refused(() => asApi('manager', 'select * from app_mkt_eng_threads'), /permission denied/);
  await refused(() => asApi('manager', 'select * from app_mkt_eng_items'), /permission denied/);
  await refused(() => rpc('manager', 'app_mkt_eng_ingest', { platform: 'facebook', kind: 'comment', external_thread_id: 'x' }), /permission denied|service_only/);
});

await check('the inbox filters by the chosen client, and a person without the client sees only the company', async () => {
  const onlyA = await rpc('manager', 'app_mkt_eng_inbox', { client_id: A, box: 'all' });
  assert.deepEqual(onlyA.threads.map((t) => t.id), [T2]);
  // The writer is not assigned to client A and holds no mkt_clients scope beyond the company itself.
  await q(`delete from app_workspace_role_permissions where role_id=$1 and permission_key='mkt_clients.view'`, [await role('content_writer')]);
  const writer = await rpc('writer', 'app_mkt_eng_inbox', { box: 'all' });
  assert.deepEqual(writer.threads.map((t) => t.id), [T1]);
  await refused(() => rpc('writer', 'app_mkt_eng_inbox', { client_id: A }), /mkt_client_denied/);
  await refused(() => rpc('writer', 'app_mkt_eng_thread', T2), /mkt_eng_missing/);
});

await check('inbox scope: own sees what is assigned to me; team sees the team\'s and the unassigned', async () => {
  assert.deepEqual((await rpc('teammate', 'app_mkt_eng_inbox', { box: 'all' })).threads, []);
  assert.equal((await rpc('lead', 'app_mkt_eng_inbox', { box: 'all' })).threads.length, 2);
  await refused(() => rpc('lead', 'app_mkt_eng_assign', T1, U.teammate), /access_denied/);
  await rpc('manager', 'app_mkt_eng_assign', T1, U.teammate);
  assert.deepEqual((await rpc('teammate', 'app_mkt_eng_inbox', { box: 'all' })).threads.map((t) => t.id), [T1]);
  assert.equal((await rpc('teammate', 'app_mkt_eng_inbox', { assigned: 'me', box: 'all' })).threads.length, 1);
  assert.equal((await rpc('lead', 'app_mkt_eng_inbox', { box: 'all' })).threads.length, 2, 'the teammate\'s thread stays in the team');
  await refused(() => rpc('manager', 'app_mkt_eng_assign', T1, U.plain), /mkt_eng_person/);
});

await check('a reply is queued, sent by the server, and the thread no longer waits', async () => {
  await refused(() => rpc('writer', 'app_mkt_eng_reply_prepare', T1, 'أهلًا', null), /access_denied/);
  await refused(() => rpc('manager', 'app_mkt_eng_reply_prepare', T1, '   ', null), /mkt_eng_empty/);
  const prep = await rpc('manager', 'app_mkt_eng_reply_prepare', T1, 'أهلًا بك، أرسلنا لك التفاصيل', null);
  assert.equal(prep.reply_to, 'c-1');
  assert.equal(prep.connection_id, COMPANY_PAGE);
  await refused(() => rpc('manager', 'app_mkt_eng_reply_prepare', T1, 'مرة أخرى', null), /mkt_eng_busy/);
  await refused(() => rpc('manager', 'app_mkt_eng_send_result', prep.item_id, 'sent', 'r-1', null), /permission denied|service_only/);
  await service('app_mkt_eng_send_result', prep.item_id, 'sent', 'r-1', null);
  const t = await rpc('manager', 'app_mkt_eng_thread', T1);
  assert.equal(t.needs_reply, false);
  assert.equal(t.items.at(-1).send_state, 'sent');
  // The platform reports our reply back: it is not a second copy.
  await comment(COMPANY_PAGE, 'c-1', [{ external_id: 'r-1', parent_external_id: 'c-1', direction: 'out', body: 'أهلًا بك، أرسلنا لك التفاصيل', sent_at: at(3) }]);
  assert.equal(await scalar(`select count(*)::int from app_mkt_eng_items where thread_id=$1 and direction='out'`, [T1]), 1);
  // A failed send keeps the reason and leaves the thread waiting.
  await comment(COMPANY_PAGE, 'c-1', [{ external_id: 'c-1b', parent_external_id: 'c-1', direction: 'in', body: 'وين الموقع؟', sent_at: at(4) }]);
  const second = await rpc('manager', 'app_mkt_eng_reply_prepare', T1, 'في شمال الرياض', null);
  await service('app_mkt_eng_send_result', second.item_id, 'failed', null, 'The platform refused the token');
  assert.equal((await rpc('manager', 'app_mkt_eng_thread', T1)).needs_reply, true);
});

await check('done and opened again; a person writing again opens a done conversation', async () => {
  await refused(() => rpc('agency', 'app_mkt_eng_set_status', T2, 'done'), /access_denied/);
  await rpc('manager', 'app_mkt_eng_set_status', T2, 'done');
  assert.equal((await rpc('manager', 'app_mkt_eng_inbox', { box: 'done' })).threads.length, 1);
  await comment(A_PAGE, 'c-2', [{ external_id: 'c-2b', parent_external_id: 'c-2', direction: 'in', body: 'متى التسليم؟', sent_at: at(5) }]);
  assert.equal(await scalar('select status from app_mkt_eng_threads where id=$1', [T2]), 'open');
});

await check('hiding a comment goes through the server; only people\'s comments', async () => {
  const item = await scalar(`select id from app_mkt_eng_items where external_id='c-1b'`);
  const out = await scalar(`select id from app_mkt_eng_items where external_id='r-1'`);
  await refused(() => rpc('manager', 'app_mkt_eng_hide_prepare', out, true), /mkt_eng_hide_kind/);
  const prep = await rpc('manager', 'app_mkt_eng_hide_prepare', item, true);
  assert.equal(prep.comment_external_id, 'c-1b');
  await service('app_mkt_eng_hide_result', item, true, null);
  assert.equal(await scalar('select hidden from app_mkt_eng_items where id=$1', [item]), true);
});

await check('AI readings: only while the switch is on; a person\'s reading stays; the thread\'s opinion follows', async () => {
  await refused(() => rpc('manager', 'app_mkt_eng_analysis_batch', {}), /mkt_eng_analysis_off/);
  await refused(() => rpc('writer', 'app_mkt_eng_settings_save', { analysis_enabled: true }), /access_denied/);
  await rpc('manager', 'app_mkt_eng_settings_save', { analysis_enabled: true });
  const batch = await rpc('manager', 'app_mkt_eng_analysis_batch', {});
  assert.equal(batch.items.length, 4);
  const byBody = Object.fromEntries(batch.items.map((i) => [i.body, i.id]));
  const first = byBody['كم السعر؟ رقمي ٠٥٥١٢٣٤٥٦٧'];
  await rpc('manager', 'app_mkt_eng_label', first, 'neutral', ['price'], true, true);
  // Only the server saves what the AI read.
  await refused(() => rpc('manager', 'app_mkt_eng_analysis_apply', []), /permission denied|service_only/);
  const n = await service('app_mkt_eng_analysis_apply', batch.items.map((i) => ({ id: i.id, sentiment: i.body.includes('رائع') ? 'positive' : 'negative',
    topics: ['delivery', 'not_a_topic'], buying_signal: false, is_question: true })));
  assert.equal(n, 3, 'the person\'s reading is not replaced');
  assert.equal(await scalar('select read_by from app_mkt_eng_items where id=$1', [first]), 'person');
  assert.deepEqual(await scalar(`select topics from app_mkt_eng_items where id=$1`, [byBody['مشروع رائع']]), ['delivery']);
  assert.equal(await scalar('select sentiment from app_mkt_eng_threads where id=$1', [T2]), 'mixed');
  assert.equal(await scalar('select buying_signal from app_mkt_eng_threads where id=$1', [T1]), true);
  // New words drop an AI reading.
  await comment(A_PAGE, 'c-2', [{ external_id: 'c-2', direction: 'in', body: 'مشروع رائع جدًا', sent_at: at(2) }]);
  assert.equal(await scalar(`select read_by from app_mkt_eng_items where external_id='c-2'`), null);
  await refused(() => rpc('manager', 'app_mkt_eng_label', first, 'angry', [], false, false), /mkt_eng_sentiment/);
});

await check('the analysis counts per client and never shows the unread as neutral', async () => {
  const all = await rpc('manager', 'app_mkt_eng_analysis', { ...PERIOD });
  assert.equal(all.total, 4);
  assert.equal(all.unread, 1);
  assert.equal(all.read, 3);
  assert.equal(all.sentiment.neutral, 1);
  assert.ok(all.topics.find((t) => t.topic === 'price'));
  const onlyA = await rpc('manager', 'app_mkt_eng_analysis', { client_id: A, ...PERIOD });
  assert.equal(onlyA.total, 2);
  await refused(() => rpc('agency', 'app_mkt_eng_analysis', {}), /access_denied/);
  assert.deepEqual(onlyA.covers, [A]);
  assert.equal(onlyA.reader, U.manager);
  // A summary reads the whole period: someone who sees only part of the inbox cannot have one written.
  await q(`insert into app_workspace_role_permissions(role_id,permission_key,scope) values ($1,'engagement.analysis','all'),($1,'engagement.analysis_run','all')`, [TEAM_ROLE]);
  await refused(() => rpc('lead', 'app_mkt_eng_digest_sample', { ...PERIOD }), /mkt_eng_summary_scope/);
  await q(`delete from app_workspace_role_permissions where role_id=$1 and permission_key in ('engagement.analysis','engagement.analysis_run')`, [TEAM_ROLE]);
  await refused(() => rpc('manager', 'app_mkt_eng_digest_save', { client_id: A, ...PERIOD, summary_ar: 'x', summary_en: 'x', covers: [A] }), /permission denied|service_only/);
  const saved = await service('app_mkt_eng_digest_save', { client_id: A, ...PERIOD, summary_ar: 'ملخص', summary_en: 'Summary', item_count: 2, covers: onlyA.covers, created_by: onlyA.reader });
  assert.ok(saved.id);
  assert.equal((await rpc('manager', 'app_mkt_eng_analysis', { client_id: A, ...PERIOD })).digest.summary_ar, 'ملخص');
  assert.equal((await rpc('manager', 'app_mkt_eng_analysis', { ...PERIOD })).digest, null, 'another client choice has its own summary');
});

await check('a person goes to Sales once, through the Sales intake, with the phone they wrote', async () => {
  const t = await rpc('manager', 'app_mkt_eng_thread', T1);
  assert.equal(t.phone_hint, await scalar(`select public.ksa_phone_canon('0551234567')`));
  await refused(() => rpc('agency', 'app_mkt_eng_to_sales', { thread_id: T1, phone: '0551234567' }), /access_denied/);
  await refused(() => rpc('manager', 'app_mkt_eng_to_sales', { thread_id: T1, phone: '12' }), /mkt_eng_phone/);
  const sent = await rpc('manager', 'app_mkt_eng_to_sales', { thread_id: T1, phone: t.phone_hint, project_id: P1, note: 'سأل عن السعر' });
  assert.equal(sent.existing, false);
  const client = (await q('select data from records where id=$1', [sent.client_id]))[0].data;
  assert.equal(client.creation_source, 'social');
  assert.equal(client.main_project_id, P1);
  assert.equal(await scalar(`select source from app_sales_interactions where event_key=$1`, [`social:${T1}`]), 'social');
  await refused(() => rpc('manager', 'app_mkt_eng_to_sales', { thread_id: T1, phone: t.phone_hint }), /mkt_eng_already_sent/);
  // The call task the Sales intake makes for any new lead, and who will call.
  assert.equal(await scalar(`select count(*)::int from records r join models m on m.id=r.model_id where m.name='followups' and app_private.sales_id(r.data->'client_id')=$1`, [sent.client_id]), 1, 'one first call is made (the intake\'s own, not a second)');
  assert.ok('caller' in sent);
  // Another marketing client's conversation does not go to the company's Sales.
  await refused(() => rpc('manager', 'app_mkt_eng_to_sales', { thread_id: T2, phone: '0551234567' }), /mkt_eng_other_client/);
  // The same number from another of the company's conversations joins the client it already is.
  const r3 = await comment(COMPANY_PAGE, 'c-3', [{ external_id: 'c-3', direction: 'in', body: 'مهتم', sent_at: at(3) }]);
  const again = await rpc('manager', 'app_mkt_eng_to_sales', { thread_id: r3.thread_id, phone: '0551234567' });
  assert.equal(again.existing, true);
  assert.equal(again.client_id, sent.client_id);
});

await check('an incoming message thread and the reader for what the caller may do', async () => {
  const dm = await service('app_mkt_eng_ingest', { platform: 'instagram', kind: 'message', connection_id: COMPANY_PAGE, external_thread_id: 'conv-1',
    person_external_id: 'igsid-1', person_name: 'Sara', items: [{ external_id: 'm-1', direction: 'in', body: 'Hello', sent_at: at(6) }] });
  assert.equal((await rpc('manager', 'app_mkt_eng_inbox', { kind: 'message', box: 'all' })).threads[0].id, dm.thread_id);
  const me = await rpc('manager', 'app_mkt_eng_me');
  assert.equal(me.can.reply, true);
  assert.equal(me.settings.analysis_enabled, true);
  assert.ok(me.accounts.some((a) => a.id === A_PAGE));
  const writerMe = await rpc('writer', 'app_mkt_eng_me');
  assert.ok(!writerMe.accounts.some((a) => a.id === A_PAGE), 'another client\'s accounts are not listed');
  const agencyMe = await rpc('agency', 'app_mkt_eng_me');
  assert.equal(agencyMe.can.reply || agencyMe.can.to_sales || agencyMe.can.inbox, false, 'an outside agency opens the section but reads and does nothing');
});

await check('the timer: due only with work, rests when told, and people cannot reach it', async () => {
  await refused(() => rpc('manager', 'app_mkt_eng_due'), /permission denied/);
  await refused(() => rpc('manager', 'app_mkt_eng_tick_note', {}), /permission denied/);
  await refused(() => asApi('manager', 'select * from app_mkt_eng_tick_state'), /permission denied/);
  assert.equal(await service('app_mkt_eng_due'), true, 'never ticked: the first call is due');
  // Switch off in the code: the route parks it for an hour.
  await service('app_mkt_eng_tick_note', { synced: false, sync_on_seconds: 0, read_rest_seconds: 3600 });
  await rpc('manager', 'app_mkt_eng_settings_save', { analysis_enabled: true, analysis_on_arrival: true });
  await comment(COMPANY_PAGE, 'c-tick', [{ external_id: 'c-tick', direction: 'in', body: 'متى التسليم؟', sent_at: at(7) }]);
  assert.equal(await service('app_mkt_eng_due'), false, 'unread waits while reading rests');
  // Switched on, reading done: an unread comment makes it due; reading off makes it not.
  await service('app_mkt_eng_tick_note', { synced: false, sync_on_seconds: 0, read_rest_seconds: 0 });
  assert.equal(await service('app_mkt_eng_due'), true, 'an unread comment while reading on arrival');
  await rpc('manager', 'app_mkt_eng_settings_save', { analysis_on_arrival: false });
  assert.equal(await service('app_mkt_eng_due'), false, 'not while the company does not read on arrival');
  // Polling: due once 5 minutes passed since the last poll, only while a platform is on.
  await service('app_mkt_eng_tick_note', { synced: true, sync_on_seconds: 3600, read_rest_seconds: 0 });
  assert.equal(await service('app_mkt_eng_due'), false, 'just polled');
  await q(`update app_mkt_eng_tick_state set synced_at = now() - interval '6 minutes'`);
  assert.equal(await service('app_mkt_eng_due'), true, 'five minutes after the last poll');
  // The hourly call that notices a platform switched on.
  await service('app_mkt_eng_tick_note', { synced: true, sync_on_seconds: 0, read_rest_seconds: 0 });
  assert.equal(await service('app_mkt_eng_due'), false);
  await q(`update app_mkt_eng_tick_state set ticked_at = now() - interval '61 minutes'`);
  assert.equal(await service('app_mkt_eng_due'), true, 'once an hour with nothing else due');
  // One run at a time: the claim takes the run; the next claim waits until the note ends it.
  await refused(() => rpc('manager', 'app_mkt_eng_tick_claim'), /permission denied/);
  await q(`update app_mkt_eng_tick_state set running_until = now() + interval '10 minutes'`);
  assert.equal(await service('app_mkt_eng_due'), false, 'not while a run is under way');
  await service('app_mkt_eng_tick_note', { switch_on: true, synced: true, sync_on_seconds: 0, read_rest_seconds: 0 });
  await q(`update app_mkt_eng_tick_state set ticked_at = now() - interval '61 minutes'`);
  assert.equal(await service('app_mkt_eng_due'), true, 'the note ended the run');
  // timer_ready: the note with the switch on, within 2 hours; people with the section may ask.
  assert.equal(await rpc('manager', 'app_mkt_eng_timer_ready'), true);
  await q(`update app_mkt_eng_tick_state set answered_on_at = now() - interval '3 hours'`);
  assert.equal(await rpc('manager', 'app_mkt_eng_timer_ready'), false);
  // A comment the AI was sent but did not read: not offered again for 10 minutes, given up after 3 tries.
  await rpc('manager', 'app_mkt_eng_settings_save', { analysis_on_arrival: true });
  await service('app_mkt_eng_tick_note', { switch_on: true, synced: true, sync_on_seconds: 0, read_rest_seconds: 0 });
  await refused(() => asApi('manager', `select public.app_mkt_eng_read_tried('{}'::uuid[], true)`), /permission denied|service_only/);
  const batch = await service('app_mkt_eng_analysis_batch', {});
  const ids = batch.items.map((i) => i.id);
  assert.ok(ids.length > 0);
  await db.exec(`SET ROLE service_role`);
  // A failed call: only delays.
  try { await q(`select public.app_mkt_eng_read_tried($1::uuid[], false)`, [ids]); } finally { await reset(); }
  assert.equal(Number((await q(`select max(read_tries) n from app_mkt_eng_items where id = any($1::uuid[])`, [ids]))[0].n), 0, 'a failure is not a try');
  assert.equal((await service('app_mkt_eng_analysis_batch', {})).items.length, 0, 'just tried: not offered again');
  assert.equal(await service('app_mkt_eng_due'), false, 'just tried: no work');
  await q(`update app_mkt_eng_items set read_tried_at = now() - interval '11 minutes' where id = any($1::uuid[])`, [ids]);
  assert.equal((await service('app_mkt_eng_analysis_batch', {})).items.length, ids.length, 'offered again after 10 minutes');
  await q(`update app_mkt_eng_items set read_tries = 3 where id = any($1::uuid[])`, [ids]);
  assert.equal((await service('app_mkt_eng_analysis_batch', {})).items.length, 0, 'given up after 3 tries');
  assert.equal(await service('app_mkt_eng_due'), false);
  // A person's own read still takes them.
  await rpc('manager', 'app_mkt_eng_settings_save', { analysis_enabled: true });
  const mine = await rpc('manager', 'app_mkt_eng_analysis_batch', {});
  assert.ok(ids.every((id) => mine.items.some((i) => i.id === id)), 'a person\'s read takes given-up items');
  const job = await q(`select schedule, command from cron.job where jobname = 'app-mkt-eng-tick'`).catch(() => []);
  if (job.length) {
    assert.equal(job[0].schedule, '30 seconds');
    assert.match(job[0].command, /mkt_eng_tick_secret/);
    assert.match(job[0].command, /app_mkt_eng_tick_claim\(\)/);
  }
});

await check('polish: the number is the person\'s own by platform id; the last poll\'s counts are kept for the section', async () => {
  // Someone else with the same display name answers under the comment and gives a number: not the person's.
  const r = await comment(COMPANY_PAGE, 'c-ph', [
    { external_id: 'c-ph', direction: 'in', body: 'كم السعر؟', author_name: 'محمد', author_external_id: 'p-c-ph', sent_at: at(1) },
    { external_id: 'c-ph-2', direction: 'in', body: 'اتصل على 0559876543', author_name: 'محمد', author_external_id: 'someone-else', parent_external_id: 'c-ph', sent_at: at(2) },
  ]);
  assert.equal((await rpc('manager', 'app_mkt_eng_thread', r.thread_id)).phone_hint ?? null, null, 'another person\'s number is not taken');
  await comment(COMPANY_PAGE, 'c-ph', [{ external_id: 'c-ph-3', direction: 'in', body: 'رقمي 0551112223', author_name: 'محمد', author_external_id: 'p-c-ph', sent_at: at(3) }]);
  assert.equal((await rpc('manager', 'app_mkt_eng_thread', r.thread_id)).phone_hint, await scalar(`select public.ksa_phone_canon('0551112223')`));
  // A reply by someone else never takes the person's place, whether it arrives first or after.
  const raw = (thread, person, items) => service('app_mkt_eng_ingest', { platform: 'facebook', kind: 'comment', connection_id: COMPANY_PAGE,
    external_thread_id: thread, person_external_id: person?.id ?? null, person_name: person?.name ?? null, items });
  const first = await raw('c-pr', null, [{ external_id: 'c-pr-2', parent_external_id: 'c-pr', direction: 'in', body: 'رقمي 0553334445', author_name: 'سعد', author_external_id: 'b', sent_at: at(1) }]);
  await raw('c-pr', { id: 'a', name: 'نورة' }, [{ external_id: 'c-pr', direction: 'in', body: 'كم السعر؟ 0556667778', author_name: 'نورة', author_external_id: 'a', sent_at: at(2) }]);
  await raw('c-pr', { id: 'b', name: 'سعد' }, [{ external_id: 'c-pr-3', parent_external_id: 'c-pr', direction: 'in', body: 'وأنا', author_name: 'سعد', author_external_id: 'b', sent_at: at(3) }]);
  const pr = await rpc('manager', 'app_mkt_eng_thread', first.thread_id);
  assert.equal(pr.person_name, 'نورة', 'the first comment\'s author stays the person');
  assert.equal(pr.phone_hint, await scalar(`select public.ksa_phone_canon('0556667778')`), 'her number, not the replier\'s');
  // The timer's last poll.
  await service('app_mkt_eng_tick_note', { switch_on: true, synced: true, sync_on_seconds: 0, read_rest_seconds: 0, last_sync: { tiktok: { posts: 4, no_account: 2, failed: 0 } } });
  const st = await rpc('manager', 'app_mkt_eng_sync_status');
  assert.equal(st.platforms.tiktok.no_account, 2);
  await service('app_mkt_eng_tick_note', { switch_on: true, synced: false, sync_on_seconds: 0, read_rest_seconds: 0 });
  assert.equal((await rpc('manager', 'app_mkt_eng_sync_status')).platforms.tiktok.no_account, 2, 'kept until the next poll');
  const plainMe = await rpc('plain', 'app_mkt_eng_me').then(() => 'allowed', (e) => e.message);
  const plainSync = await rpc('plain', 'app_mkt_eng_sync_status').then(() => 'allowed', (e) => e.message);
  assert.equal(plainSync === 'allowed', plainMe === 'allowed', `sync status follows the section: me ${plainMe}, sync ${plainSync}`);
});

await check('leftovers: a reply or hide keeps a fixed reason; older threads name the first commenter again', async () => {
  const ingest = (thread, items, person) => service('app_mkt_eng_ingest', { platform: 'facebook', kind: 'comment', connection_id: COMPANY_PAGE,
    external_thread_id: thread, person_external_id: person.person_external_id, person_name: person.person_name, items });
  const t = await ingest('c-left', [{ external_id: 'c-left', direction: 'in', body: 'سؤال', author_name: 'هند', author_external_id: 'h', sent_at: at(1) }],
    { person_external_id: 'h', person_name: 'هند' });
  await reset();
  const out = await scalar(`insert into app_mkt_eng_items(thread_id,direction,body,send_state) values($1,'out','رد','queued') returning id`, [t.thread_id]);
  const top = await scalar(`select id from app_mkt_eng_items where thread_id=$1 and external_id='c-left'`, [t.thread_id]);
  await service('app_mkt_eng_send_result', out, 'failed', null, '(#200) Permissions error from graph.facebook.com token=abc');
  assert.equal(await scalar('select send_error from app_mkt_eng_items where id=$1', [out]), 'failed', 'free text is never kept');
  await service('app_mkt_eng_send_result', out, 'unclear', null, 'socket hang up');
  assert.equal(await scalar('select send_error from app_mkt_eng_items where id=$1', [out]), 'no_answer', 'an unclear send with free text keeps no_answer');
  await service('app_mkt_eng_send_result', out, 'unclear', null, 'no_answer');
  assert.equal(await scalar('select send_error from app_mkt_eng_items where id=$1', [out]), 'no_answer');
  await service('app_mkt_eng_hide_result', top, true, 'ECONNRESET 10.0.0.1:443');
  assert.equal(await scalar('select hide_error from app_mkt_eng_items where id=$1', [top]), 'failed');
  await service('app_mkt_eng_hide_result', top, true, 'reconnect');
  assert.equal(await scalar('select hide_error from app_mkt_eng_items where id=$1', [top]), 'reconnect');
  // Rows as an older release left them, then the migration's one-time repair.
  await reset();
  await q(`update app_mkt_eng_items set send_error='Request failed: secret detail' where id=$1`, [out]);
  await q(`update app_mkt_eng_items set hide_error='Switched off' where id=$1`, [top]);
  await q(`update app_mkt_eng_threads set person_external_id='replier', person_name='سعد' where id=$1`, [t.thread_id]);
  const old = await ingest('c-old', [{ external_id: 'c-old', direction: 'in', body: 'كم؟', author_name: 'ريم', sent_at: at(2) }],
    { person_external_id: 'r', person_name: 'ريم' });
  // A thread created by a reply whose first comment was never stored.
  const orphan = await service('app_mkt_eng_ingest', { platform: 'instagram', kind: 'comment', connection_id: COMPANY_PAGE, external_thread_id: 'c-orphan',
    person_external_id: 'x', person_name: 'خالد', items: [{ external_id: 'c-orphan-2', parent_external_id: 'c-orphan', direction: 'in', body: 'وأنا', author_name: 'خالد', sent_at: at(3) }] });
  // An Instagram thread whose person came from a reply.
  const ig = await service('app_mkt_eng_ingest', { platform: 'instagram', kind: 'comment', connection_id: COMPANY_PAGE, external_thread_id: 'c-ig',
    person_external_id: 'ig-a', person_name: 'nora.re', items: [{ external_id: 'c-ig', direction: 'in', body: 'السعر؟', author_name: 'nora.re', author_external_id: 'ig-a', sent_at: at(2) }] });
  await reset();
  await q(`update app_mkt_eng_threads set person_external_id='replier2', person_name='فهد' where id=$1`, [old.thread_id]);
  await q(`update app_mkt_eng_threads set person_external_id='ig-b', person_name='saad.k', person_handle='saad.k' where id=$1`, [ig.thread_id]);
  const { readFileSync } = await import('node:fs');
  const file = readFileSync(new URL('../supabase/migrations/20261222200000_marketing_engagement_leftovers.sql', import.meta.url), 'utf8');
  await db.exec(file.slice(file.indexOf('-- Repair 1'), file.lastIndexOf('COMMIT;')));
  assert.equal(await scalar('select send_error from app_mkt_eng_items where id=$1', [out]), 'no_answer', 'an unclear reply keeps no_answer');
  assert.equal(await scalar('select hide_error from app_mkt_eng_items where id=$1', [top]), 'switched_off');
  assert.deepEqual((await q('select person_handle from app_mkt_eng_threads where id=$1', [ig.thread_id]))[0], { person_handle: 'nora.re' }, 'instagram keeps the first commenter\'s handle');
  assert.deepEqual((await q('select person_external_id, person_name from app_mkt_eng_threads where id=$1', [orphan.thread_id]))[0],
    { person_external_id: null, person_name: null }, 'no stored first comment: no person, as today');
  const fixed = await q('select person_external_id, person_name from app_mkt_eng_threads where id=$1', [t.thread_id]);
  assert.deepEqual(fixed[0], { person_external_id: 'h', person_name: 'هند' }, 'by the first comment\'s id');
  const byName = await q('select person_external_id, person_name from app_mkt_eng_threads where id=$1', [old.thread_id]);
  assert.deepEqual(byName[0], { person_external_id: null, person_name: 'ريم' }, 'no id on the first comment: its name, the id forgotten');
  await ingest('c-old', [{ external_id: 'c-old', direction: 'in', body: 'كم؟', author_name: 'ريم', author_external_id: 'r', sent_at: at(2) }],
    { person_external_id: 'r', person_name: 'ريم' });
  assert.equal(await scalar('select person_external_id from app_mkt_eng_threads where id=$1', [old.thread_id]), 'r', 'the next event sets the id again');
});

console.log(`${passed} marketing engagement checks passed`);

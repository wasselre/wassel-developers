// Local PGlite checks for 20261217900000_whatsapp_workspace.sql (owner, 2026-12-15: WhatsApp is its own workspace).
// Before and after the migration, every person's answer for every moved key, asked under its old workspace, is read
// and must not change; the new keys in the WhatsApp workspace answer the same; the chats section opens for whoever
// had the Sales chats; the conversation keys stay in Sales; Sales twins follow their Sales role from then on; a
// replay changes nothing. Synthetic data only: no environment files, remote database or provider calls.
// Run with: node scripts/test-whatsapp-workspace-database.mjs
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { bootAssistantDatabase, PEOPLE, uuid } from './lib/assistant-database.mjs';

const db = await bootAssistantDatabase();
const migrations = readdirSync('supabase/migrations');
const fileOf = (suffix) => {
  const name = migrations.find((n) => n.endsWith(suffix));
  if (!name) throw new Error(`No migration ${suffix}`);
  return name;
};
const run = async (label, sql) => {
  try { await db.exec(sql); }
  catch (e) { console.error('MIGRATION FAILED:', label, e.message, e.where ?? ''); process.exit(1); }
};
const load = async (suffix) => run(suffix, readFileSync('supabase/migrations/' + fileOf(suffix), 'utf8'));
// One statement of a migration this test cannot load whole (as scripts/test-access-speed-database.mjs).
const statement = (suffix, head) => {
  const text = readFileSync('supabase/migrations/' + fileOf(suffix), 'utf8');
  const start = text.indexOf(head);
  if (start < 0) throw new Error(`${head} not in ${suffix}`);
  if (head.startsWith('CREATE TABLE') || head.startsWith('ALTER TABLE')) return text.slice(start, text.indexOf(';', start) + 1);
  if (head.startsWith('DROP TRIGGER') || head.startsWith('CREATE TRIGGER')) return text.slice(start, text.indexOf(';', start) + 1);
  const open = text.indexOf('$$', start);
  const close = text.indexOf('$$', open + 2);
  return text.slice(start, text.indexOf(';', close) + 1);
};

// ---------------------------------------------------------------- the access layer as it stands today
await load('_workspace_kinds.sql');
await run('feature permissions', statement('_feature_permissions.sql', 'CREATE OR REPLACE FUNCTION app_private.can_configure('));
await run('brokers moves', `${statement('_brokers_workspace.sql', 'CREATE TABLE IF NOT EXISTS app_private.permission_moves (')}
  ${statement('_brokers_workspace.sql', 'CREATE OR REPLACE FUNCTION public.app_user_holds(')}`);
await run('access speed', `${statement('_access_speed.sql', 'CREATE OR REPLACE FUNCTION app_private.user_scope(')}
  ${statement('_access_speed.sql', 'CREATE OR REPLACE FUNCTION app_private.can_in(')}
  ${statement('_access_speed.sql', 'CREATE OR REPLACE FUNCTION app_private.can(p_kind text, p_key text)')}
  ${statement('_access_speed.sql', 'CREATE OR REPLACE FUNCTION app_private.has(')}`);
await run('brokers follow', `${statement('_brokers_follow_sales.sql', 'ALTER TABLE public.app_workspace_roles ADD COLUMN IF NOT EXISTS follows_role_id')}
  ${statement('_brokers_follow_sales.sql', 'CREATE OR REPLACE FUNCTION app_private.role_follow_roles()')}
  ${statement('_brokers_follow_sales.sql', 'CREATE OR REPLACE FUNCTION app_private.role_follow_members()')}
  ${statement('_brokers_follow_sales.sql', 'CREATE TRIGGER app_role_follow_roles')}
  ${statement('_brokers_follow_sales.sql', 'CREATE TRIGGER app_role_follow_members')}`);

// The moved keys this chain does not seed, with their real labels.
await db.exec(`INSERT INTO app_permission_catalog(key, workspace_kind, scoped, external, label_en, label_ar, sort) VALUES
  ('lines.assign', 'sales', false, false, 'See WhatsApp lines and choose who owns each', 'عرض خطوط واتساب وتحديد مسؤول كل خط', 77),
  ('templates.manage', 'sales', false, false, 'Create and delete WhatsApp message templates', 'إنشاء قوالب رسائل واتساب وحذفها', 49),
  ('tags.manage', 'sales', false, false, 'Create, rename and delete conversation tags', 'إنشاء وسوم المحادثات وتعديلها وحذفها', 48),
  ('conversations.tag', 'sales', false, false, 'Tag WhatsApp conversations', 'وضع الوسوم على محادثات واتساب', 47),
  ('whatsapp.lines.order', 'technical', false, true, 'Order and set up WhatsApp lines', 'طلب خطوط واتساب وإعدادها', 82),
  ('whatsapp.lines.cancel', 'technical', false, true, 'Cancel WhatsApp line orders', 'إلغاء خطوط واتساب', 83),
  ('whatsapp.usage.view', 'technical', false, false, 'See WhatsApp usage', 'عرض استهلاك واتساب', 84),
  ('whatsapp.official.connect', 'technical', false, false, 'Connect an official WhatsApp line', 'ربط واتساب الرسمي', 63)
ON CONFLICT (key) DO NOTHING`);

const q = async (sql, args = []) => (await db.query(sql, args)).rows;
const scalar = async (sql, args = []) => Object.values((await q(sql, args))[0] ?? { v: null })[0];
let passed = 0;
const check = async (name, fn) => {
  try { await fn(); passed += 1; console.log('ok', name); }
  catch (e) { console.error('FAIL', name, '\n ', e.message, e.where ? `\n  where: ${e.where}` : ''); process.exitCode = 1; }
};
const ws = async (kind) => scalar('select id from app_workspaces where kind = $1 order by created_at limit 1', [kind]);
const SALES = await ws('sales');
const TECH = await ws('technical');
const roleIn = async (w, key) => scalar('select id from app_workspace_roles where workspace_id = $1 and key = $2', [w, key]);

// ---------------------------------------------------------------- people, as a company has them
// Sales: a manager with every Sales WhatsApp key, an agent (own chats), someone removed and someone invited from
// Sales, a person on the default role only. Technical: an admin with the four line keys and the line alerts, a
// second Technical role with usage only, and a Technical admin who is not in Sales at all.
const P = { ...PEOPLE, removed: uuid(5), invited: uuid(6), defaultOnly: uuid(7), techOnly: uuid(8), usage: uuid(9), lateAgent: uuid(10), inactive: uuid(11) };
for (const [name, id] of Object.entries(P)) {
  await db.query(`insert into users(id,name_ar,name_en,email,auth_uid,is_active,profile_id) values($1,$2,$2,$3,$1,$4,$5) on conflict (id) do nothing`,
    [id, name, `${name}@example.test`, name !== 'inactive', uuid(100)]);
}
const SALES_KEYS = ['lines.assign', 'templates.manage', 'tags.manage', 'broadcasts.view', 'broadcasts.send', 'automations.view', 'automations.manage',
  'assistant.view', 'assistant.manage', 'assistant.try', 'assistant.rules', 'assistant.stop'];
const TECH_KEYS = ['whatsapp.lines.order', 'whatsapp.lines.cancel', 'whatsapp.official.connect', 'connections.alerts.manage', 'whatsapp.usage.view'];
const STAY = ['conversations.view', 'conversations.send', 'conversations.tag', 'conversations.line_status'];
const grant = async (role, keys, scope = 'all') => {
  for (const key of keys) await db.query(`insert into app_workspace_role_permissions(role_id, permission_key, scope) values($1,$2,$3)
    on conflict (role_id, permission_key) do update set scope = excluded.scope`, [role, key, scope]);
};
const member = async (w, user, roles, status = 'active') => {
  const id = await scalar(`insert into app_workspace_members(workspace_id, user_id, status) values($1,$2,$3)
    on conflict (workspace_id, user_id) do update set status = excluded.status returning id`, [w, user, status]);
  for (const role of roles) await db.query('insert into app_workspace_member_roles(member_id, role_id) values($1,$2) on conflict do nothing', [id, role]);
};
const salesManager = await roleIn(SALES, 'manager');
const salesAgent = await roleIn(SALES, 'agent');
await grant(salesManager, [...SALES_KEYS, ...STAY, 'workspace.roles.manage', 'workspace.members.manage', 'workspace.teams.manage']);
await grant(salesAgent, ['conversations.send', 'conversations.tag', 'conversations.line_status']);
await grant(salesAgent, ['conversations.view'], 'own');
// The default roles (20261102100400) as a company has them: «عضو» in Sales and Technical.
for (const w of [SALES, TECH]) {
  if (await scalar('select default_role_id from app_workspaces where id = $1', [w])) continue;
  const id = await scalar(`insert into app_workspace_roles(workspace_id, key, name_en, name_ar, sort) values($1,'member','Member','عضو',1000) returning id`, [w]);
  await db.query('update app_workspaces set default_role_id = $1 where id = $2', [id, w]);
}
const salesDefault = await scalar('select default_role_id from app_workspaces where id = $1', [SALES]);
await grant(salesDefault, ['conversations.line_status', 'assistant.view']);
await grant(salesDefault, ['conversations.view'], 'own');
await member(SALES, P.manager, [salesManager]);
await member(SALES, P.agent, [salesAgent]);
await member(SALES, P.removed, [salesManager], 'removed');
await member(SALES, P.invited, [salesAgent], 'invited');
await member(SALES, P.techOnly, [], 'removed');
const techAdmin = await scalar(`insert into app_workspace_roles(workspace_id, key, name_en, name_ar, sort) values($1,'admin','Technical Admin','المسؤول التقني',20)
  on conflict (workspace_id, key) do update set name_en = excluded.name_en, name_ar = excluded.name_ar returning id`, [TECH]);
const techUsage = await scalar(`insert into app_workspace_roles(workspace_id, key, name_en, name_ar, sort) values($1,'usage_reader','Usage reader','قارئ الاستهلاك',30) returning id`, [TECH]);
await grant(techAdmin, [...TECH_KEYS, 'workspace.members.manage']);
await grant(techUsage, ['whatsapp.usage.view']);
await member(TECH, P.other, [techAdmin]);
await member(TECH, P.usage, [techUsage]);
await member(TECH, P.manager, [techUsage], 'removed');
await member(TECH, P.techOnly, [techAdmin]);

// ---------------------------------------------------------------- the answers before
const everyone = Object.entries(P);
const asked = [...SALES_KEYS.map((k) => ['sales', k]), ...TECH_KEYS.map((k) => ['technical', k]), ...STAY.map((k) => ['sales', k])];
const answers = async () => {
  const out = {};
  for (const [name, id] of everyone) {
    await db.exec(`SET ROLE authenticated; SELECT set_config('test.auth_uid','${id}',false);`);
    for (const [kind, key] of asked) out[`${name} ${kind}/${key} can`] = await scalar('select app_private.can($1,$2)', [kind, key]);
    await db.exec(`RESET ROLE; SELECT set_config('test.auth_uid','',false);`);
    for (const [kind, key] of asked) out[`${name} ${kind}/${key} holds`] = await scalar('select public.app_user_holds($1,$2,$3)', [id, kind, key]);
  }
  return out;
};
const before = await answers();
// The test is only worth something if the people differ.
assert.equal(before['manager sales/broadcasts.send can'], 'all');
assert.equal(before['agent sales/broadcasts.send can'], 'none');
assert.equal(before['other technical/whatsapp.lines.order can'], 'all');
assert.equal(before['defaultOnly sales/assistant.view can'], 'all');
assert.equal(before['removed sales/assistant.view can'], 'none');

// ---------------------------------------------------------------- this release
await load('_whatsapp_workspace.sql');
const WA = await ws('whatsapp');
const after = await answers();
const NEW = { 'lines.assign': 'whatsapp.lines.assign', 'templates.manage': 'whatsapp.templates.manage', 'tags.manage': 'whatsapp.tags.manage',
  'broadcasts.view': 'whatsapp.broadcasts.view', 'broadcasts.send': 'whatsapp.broadcasts.send', 'automations.view': 'whatsapp.automations.view',
  'automations.manage': 'whatsapp.automations.manage', 'assistant.view': 'whatsapp.assistant.view', 'assistant.manage': 'whatsapp.assistant.manage',
  'assistant.try': 'whatsapp.assistant.try', 'assistant.rules': 'whatsapp.assistant.rules', 'assistant.stop': 'whatsapp.assistant.stop',
  'connections.alerts.manage': 'whatsapp.alerts.manage' };
const newKey = (key) => NEW[key] ?? key;
const asNew = async (id, key) => {
  await db.exec(`SET ROLE authenticated; SELECT set_config('test.auth_uid','${id}',false);`);
  try { return await scalar("select app_private.can('whatsapp',$1)", [key]); }
  finally { await db.exec(`RESET ROLE; SELECT set_config('test.auth_uid','',false);`); }
};

// techOnly is the one person whose answers may change, and only by losing the moved Technical keys: a status here
// follows Sales (as in Brokers), and they are removed from Sales. The migration names them in a NOTICE; TEST has none.
const EDGE = new Set(['techOnly']);
await check('every old key asked under its old workspace answers as before, for everyone', async () => {
  const changed = Object.keys(before).filter((k) => !EDGE.has(k.split(' ')[0]) && before[k] !== after[k]).map((k) => `${k}: ${before[k]} -> ${after[k]}`);
  assert.deepEqual(changed, []);
});
await check('someone removed from Sales but holding a Technical twin loses only those keys (fail closed)', async () => {
  const changed = Object.keys(before).filter((k) => k.startsWith('techOnly ') && before[k] !== after[k]);
  assert.ok(changed.length > 0);
  assert.ok(changed.every((k) => TECH_KEYS.some((key) => k.includes(`technical/${key} `)) && (after[k] === 'none' || after[k] === false)), changed.join(', '));
});
await check('the new keys in the WhatsApp workspace answer what the old keys answered', async () => {
  const wrong = [];
  for (const [name, id] of everyone.filter(([n]) => !EDGE.has(n))) {
    for (const [kind, key] of asked.filter(([, k]) => !STAY.includes(k))) {
      const now = await asNew(id, newKey(key));
      if (now !== before[`${name} ${kind}/${key} can`]) wrong.push(`${name} ${key}: ${before[`${name} ${kind}/${key} can`]} vs ${now}`);
    }
  }
  assert.deepEqual(wrong, []);
});
await check('the chats section opens for exactly those who had the Sales chats', async () => {
  const wrong = [];
  for (const [name, id] of everyone) {
    const had = before[`${name} sales/conversations.view can`] !== 'none';
    const has = (await asNew(id, 'whatsapp.inbox.view')) !== 'none';
    if (had !== has) wrong.push(`${name}: ${had} vs ${has}`);
  }
  assert.deepEqual(wrong, []);
});
await check('the conversation keys stay in Sales, and nothing is moved twice', async () => {
  assert.deepEqual((await q(`select key, workspace_kind from app_permission_catalog where key like 'conversations.%' and workspace_kind <> 'sales'`)), []);
  assert.equal(Number(await scalar(`select count(*) from app_private.permission_moves where to_kind = 'whatsapp'`)), 17);
  assert.equal(Number(await scalar(`select count(*) from app_private.permission_moves where from_key like 'conversations.%'`)), 0);
});
await check('old names leave the catalogue and the old roles; kept names change workspace', async () => {
  assert.deepEqual(await q(`select key from app_permission_catalog where key = any($1)`, [[...SALES_KEYS, 'connections.alerts.manage']]), []);
  assert.deepEqual((await q(`select key from app_permission_catalog where key like 'whatsapp.%' and workspace_kind <> 'whatsapp'`)), []);
  const left = await q(`select r.key, rp.permission_key from app_workspace_role_permissions rp join app_workspace_roles r on r.id = rp.role_id
    where r.workspace_id in ($1,$2) and (rp.permission_key like 'whatsapp.%' or rp.permission_key = any($3))`, [SALES, TECH, [...SALES_KEYS, 'connections.alerts.manage']]);
  assert.deepEqual(left, []);
  const labels = await q(`select label_ar from app_permission_catalog where key = 'whatsapp.alerts.manage'`);
  assert.equal(labels[0].label_ar, 'اختيار من يُبلَّغ عند انقطاع خط واتساب');
});
await check('twins: Sales twins follow their role; a chats-only role has none; Technical twins are their own roles', async () => {
  const roles = await q(`select r.key, r.name_ar, s.key follows from app_workspace_roles r left join app_workspace_roles s on s.id = r.follows_role_id
    where r.workspace_id = $1 order by r.sort, r.key`, [WA]);
  const byKey = Object.fromEntries(roles.map((r) => [r.key, r]));
  assert.equal(byKey.manager.follows, 'manager');
  // The agent role held only the chats keys, which stay in Sales: no second inbox (review BW-3).
  assert.equal(byKey.agent, undefined);
  assert.equal(byKey.member.follows, null);
  assert.equal(byKey.technical_admin.follows, null);
  assert.equal(byKey.technical_admin.name_ar, 'المسؤول التقني');
  assert.equal(byKey.technical_usage_reader.follows, null);
  // Administration: what the Sales role held, never teams; Technical twins administer nothing here (review BW-4).
  const adminKeys = await q(`select r.key, rp.permission_key from app_workspace_role_permissions rp join app_workspace_roles r on r.id = rp.role_id
    where r.workspace_id = $1 and rp.permission_key like 'workspace.%' order by 1, 2`, [WA]);
  const sourceAdmin = await q(`select case when w.kind = 'technical' then 'technical_' || r.key else r.key end as key, rp.permission_key
    from app_workspace_role_permissions rp join app_workspace_roles r on r.id = rp.role_id join app_workspaces w on w.id = r.workspace_id
    where w.kind = 'sales' and r.key = 'manager'
      and rp.permission_key in ('workspace.members.manage','workspace.roles.manage','workspace.settings.manage','workspace.settings.view') order by 1, 2`);
  assert.deepEqual(adminKeys.map((r) => `${r.key}:${r.permission_key}`), sourceAdmin.map((r) => `${r.key}:${r.permission_key}`));
  assert.ok(sourceAdmin.length >= 2);
  assert.ok(!adminKeys.some((r) => r.key.startsWith('technical_')));
});
await check('statuses: removed and invited Sales people stay so here; a Technical admin outside Sales is active', async () => {
  const rows = Object.fromEntries((await q(`select user_id, status from app_workspace_members where workspace_id = $1`, [WA])).map((r) => [r.user_id, r.status]));
  assert.equal(rows[P.removed], 'removed');
  assert.equal(rows[P.invited], 'invited');
  assert.equal(rows[P.other], 'active');
  // Removed from Technical: their usage role is not copied.
  assert.equal(Number(await scalar(`select count(*) from app_workspace_member_roles mr join app_workspace_members m on m.id = mr.member_id
    join app_workspace_roles r on r.id = mr.role_id where m.workspace_id = $1 and m.user_id = $2 and r.key = 'technical_usage_reader'`, [WA, P.manager])), 0);
});
await check('the access record names the Technical holders left inactive (review BW-5)', async () => {
  const listed = await scalar(`select payload->'technical_holders_not_active_in_sales' from app_access_audit where workspace_id = $1 and action = 'workspace_split'`, [WA]);
  assert.deepEqual(listed, [P.techOnly]);
});
await check('after the release a Sales role change reaches its twin (follow), a Technical one does not', async () => {
  await member(SALES, P.lateAgent, [salesManager]);
  assert.equal(await asNew(P.lateAgent, 'whatsapp.broadcasts.send'), 'all');
  await db.query(`delete from app_workspace_member_roles where role_id = $1 and member_id = (select id from app_workspace_members where workspace_id = $2 and user_id = $3)`, [salesManager, SALES, P.lateAgent]);
  assert.equal(Number(await scalar(`select count(*) from app_workspace_member_roles mr join app_workspace_members m on m.id = mr.member_id
    where m.workspace_id = $1 and m.user_id = $2`, [WA, P.lateAgent])), 0);
  await member(TECH, P.lateAgent, [techAdmin]);
  assert.equal(await asNew(P.lateAgent, 'whatsapp.lines.order'), 'none');
});
await check('after the release, removing or inviting someone in Sales reaches the default role here too (review BW-1)', async () => {
  // A default-only person with no row here: the default twin gave them the assistant view.
  assert.equal(await asNew(P.defaultOnly, 'whatsapp.assistant.view'), 'all');
  await member(SALES, P.defaultOnly, [], 'removed');
  assert.equal(await scalar('select status from app_workspace_members where workspace_id = $1 and user_id = $2', [WA, P.defaultOnly]), 'removed');
  assert.equal(await asNew(P.defaultOnly, 'whatsapp.assistant.view'), 'none');
  await member(SALES, P.defaultOnly, [], 'active');
  assert.equal(await asNew(P.defaultOnly, 'whatsapp.assistant.view'), 'all');
  // Someone newly invited to Sales is invited here too, and an active new member gets no row of their own.
  const fresh = uuid(12), active = uuid(13);
  for (const [name, id] of [['fresh', fresh], ['freshActive', active]]) {
    await db.query(`insert into users(id,name_ar,name_en,email,auth_uid,is_active,profile_id) values($1,$2,$2,$3,$1,true,$4)`, [id, name, `${name}@example.test`, uuid(100)]);
  }
  await member(SALES, fresh, [], 'invited');
  await member(SALES, active, []);
  assert.equal(await scalar('select status from app_workspace_members where workspace_id = $1 and user_id = $2', [WA, fresh]), 'invited');
  assert.equal(await asNew(fresh, 'whatsapp.assistant.view'), 'none');
  assert.equal(await scalar('select count(*)::int from app_workspace_members where workspace_id = $1 and user_id = $2', [WA, active]), 0);
});
await check('a replay changes nothing', async () => {
  const snapshot = async () => JSON.stringify(await q(`select r.key, rp.permission_key, rp.scope from app_workspace_role_permissions rp
    join app_workspace_roles r on r.id = rp.role_id order by r.workspace_id, r.key, rp.permission_key`))
    + JSON.stringify(await q(`select workspace_id, user_id, status from app_workspace_members order by 1, 2`))
    + JSON.stringify(await q(`select key, workspace_kind, label_ar from app_permission_catalog order by key`));
  const once = await snapshot();
  await load('_whatsapp_workspace.sql');
  assert.equal(await snapshot(), once);
});

console.log(`${passed} checks passed`);

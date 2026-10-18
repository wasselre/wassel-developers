// Local PGlite checks for the ManyChat «تجاهل» rule (migration 20261019000000,
// docs/manychat-ignore-tag.md): tagged clients at «جديد»/«مهتم» become «غير مؤهل»,
// their open tasks are cancelled, new tasks are born cancelled while the tag
// stays, advanced stages are left alone, and removing the tag returns the client
// to «جديد». Synthetic data only. Run: node scripts/manychat-ignore/checks.mjs
import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const db = new PGlite();
await db.exec(`
CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
CREATE SCHEMA alkhoyool_private;
CREATE TABLE public.models(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text UNIQUE);
CREATE TABLE public.records(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), model_id uuid REFERENCES models, data jsonb NOT NULL, created_at timestamptz DEFAULT now());
CREATE TABLE public.alkhoyool_manychat_client_links(account_id text, contact_id text, client_id uuid, linked_at timestamptz DEFAULT now(), PRIMARY KEY(account_id, contact_id));
CREATE TABLE public.alkhoyool_manychat_items(account_id text, contact_id text, source_key text, item_kind text, sort_id bigint, occurred_at timestamptz, payload jsonb,
  PRIMARY KEY(account_id, contact_id, source_key));
CREATE FUNCTION alkhoyool_private.sales_id(p jsonb) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE jsonb_typeof(p) WHEN 'array' THEN p->>0 WHEN 'object' THEN coalesce(p->>'user_id',p->>'id') ELSE p#>>'{}' END $$;
`);
await db.exec(readFileSync('supabase/migrations/20261019000000_alkhoyool_manychat_ignore_tag.sql', 'utf8'));

const model = async (name) => (await db.query('insert into models(name) values ($1) returning id', [name])).rows[0].id;
const M = { clients: await model('clients'), followups: await model('followups') };
const client = async (stage, status) => (await db.query('insert into records(model_id, data) values ($1, $2) returning id',
  [M.clients, { client_name: 'x', client_stage: stage, client_status: status }])).rows[0].id;
const task = async (cid, status = 'open') => (await db.query('insert into records(model_id, data) values ($1, $2) returning id',
  [M.followups, { client_id: cid, followup_type: 'appointment_booking_call', followup_status: status, sales_rep: 'rep-1' }])).rows[0].id;
const get = async (id) => (await db.query('select data from records where id = $1', [id])).rows[0].data;
const link = (contact, cid) => db.query(`insert into alkhoyool_manychat_client_links(account_id, contact_id, client_id) values ('1569714', $1, $2)`, [contact, cid]);
let n = 0;
const tagEvent = (contact, ev, minutesAgo, tagId = 49031439) => db.query(
  `insert into alkhoyool_manychat_items values ('1569714', $1, $2, 'system', $3, now() - make_interval(mins => $4), $5)`,
  [contact, `e${++n}`, n, minutesAgo, { sourceEventType: ev, model: { tag_id: tagId, title: 'تجاهل' } }]);
const results = [];
const check = async (name, fn) => { await fn(); results.push(name); console.log('ok -', name); };

const NEW = await client('جديد', 'جديد'), INT = await client('مهتم', 'مهتم'), WON = await client('مغلق ناجح', 'تم الإفراغ'), OTHER = await client('جديد', 'جديد');
await link('1', NEW); await link('2', INT); await link('3', WON); await link('4', OTHER);
const T1 = await task(NEW), T2 = await task(WON), T3 = await task(OTHER);

await check('the tag makes «جديد» and «مهتم» clients «غير مؤهل» and cancels their open tasks', async () => {
  await tagEvent('1', 'tag_added', 10); await tagEvent('2', 'tag_added', 10);
  const a = await get(NEW), b = await get(INT);
  assert.deepEqual([a.client_stage, a.client_status, a.not_qualified_source, a.stage_before_ignore], ['غير مؤهل', 'غير مهتم', 'manychat_ignore', 'جديد']);
  assert.equal(b.client_stage, 'غير مؤهل');
  const t = await get(T1);
  assert.deepEqual([t.followup_status, t.cancel_reason, t.sales_rep], ['cancelled', 'manychat_ignore', null]);
});

await check('clients further along are left alone, with their tasks', async () => {
  await tagEvent('3', 'tag_added', 10);
  assert.equal((await get(WON)).client_stage, 'مغلق ناجح');
  assert.equal((await get(T2)).followup_status, 'open');
  assert.equal((await get(T3)).followup_status, 'open'); // an untagged client is untouched
});

await check('while the tag stays, a new task is born cancelled and unassigned', async () => {
  const t = await get(await task(NEW));
  assert.deepEqual([t.followup_status, t.cancel_reason, t.sales_rep], ['cancelled', 'manychat_ignore', null]);
  assert.equal((await get(await task(OTHER))).followup_status, 'open');
});

await check('an older event arriving late never flips the state; another tag is ignored', async () => {
  await tagEvent('1', 'tag_removed', 60); // older than the "added"
  assert.equal((await get(NEW)).client_stage, 'غير مؤهل');
  await tagEvent('4', 'tag_added', 1, 12345);
  assert.equal((await get(OTHER)).client_stage, 'جديد');
});

await check('removing the tag returns the client to «جديد» and allows tasks again', async () => {
  await tagEvent('1', 'tag_removed', 1);
  const a = await get(NEW);
  assert.deepEqual([a.client_stage, a.client_status, a.not_qualified_source], ['جديد', 'جديد', undefined]);
  assert.equal((await get(await task(NEW))).followup_status, 'open');
  assert.equal((await db.query(`select removed_at is not null r from alk_manychat_ignored where contact_id = '1'`)).rows[0].r, true);
});

await check('a contact linked to a client later brings the rule with it', async () => {
  await tagEvent('9', 'tag_added', 5); // no client yet
  const LATE = await client('جديد', 'جديد');
  await link('9', LATE);
  assert.equal((await get(LATE)).client_stage, 'غير مؤهل');
});

await check('a client stays «غير مؤهل» while another of its contacts still has the tag', async () => {
  const TWO = await client('جديد', 'جديد');
  await link('21', TWO); await link('22', TWO);
  await tagEvent('21', 'tag_added', 5); await tagEvent('22', 'tag_added', 5);
  await tagEvent('21', 'tag_removed', 1);
  assert.equal((await get(TWO)).client_stage, 'غير مؤهل');
  await tagEvent('22', 'tag_removed', 0);
  assert.equal((await get(TWO)).client_stage, 'جديد');
});

console.log(`\n${results.length} «تجاهل» checks passed.`);

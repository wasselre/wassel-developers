// Local PGlite checks for app-chosen broadcast audiences (migration 20261011180000,
// docs/manychat-broadcasts.md): who may create, the frozen audience (linked WhatsApp
// contacts, retired clients out, recent recipients skipped), idempotent create,
// claim/finish with retries, and the per-recipient results (tap on the broadcast's
// own message, typed reply, sales request, call, appointment, nothing). Synthetic data only.
import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const db = new PGlite();
await db.exec(`
CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
CREATE SCHEMA alkhoyool_private;
CREATE TABLE public.users(id uuid PRIMARY KEY, name_ar text DEFAULT '', name_en text DEFAULT '', email text);
CREATE TABLE public.models(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text UNIQUE);
CREATE TABLE public.records(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), model_id uuid REFERENCES models, data jsonb NOT NULL, created_at timestamptz DEFAULT now());
CREATE TABLE public.alkhoyool_manychat_contacts(account_id text, contact_id text, display_name text NOT NULL DEFAULT '', phone text, whatsapp_id text, profile jsonb NOT NULL DEFAULT '{}', history_complete boolean NOT NULL DEFAULT false, PRIMARY KEY(account_id, contact_id));
CREATE TABLE public.alkhoyool_manychat_client_links(account_id text, contact_id text, client_id uuid, matched_phone text, match_method text DEFAULT 'exact_normalized_phone', linked_at timestamptz DEFAULT now(), PRIMARY KEY(account_id, contact_id));
CREATE TABLE public.alkhoyool_manychat_items(account_id text, contact_id text, item_kind text, direction text, sort_id bigint, occurred_at timestamptz, text_content text, payload jsonb);
CREATE TABLE public.alk_sales_requests(client_id uuid, contact_id text, requested_at timestamptz);
CREATE TABLE public.alk_manychat_signal_events(account_id text, contact_id text, meaning text, at timestamptz);
CREATE FUNCTION public._link_client_id_of(d jsonb) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN jsonb_typeof(d->'client_link') = 'array' THEN nullif(d->'client_link'->>0, '') ELSE nullif(d->>'client_link', '') END $$;
CREATE FUNCTION alkhoyool_private.manychat_client_phone(raw text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN d = '' THEN NULL WHEN d LIKE '966%' THEN d WHEN d LIKE '0%' THEN '966' || substring(d FROM 2) ELSE d END
    FROM (SELECT regexp_replace(coalesce(raw, ''), '[^0-9]', '', 'g') d) z $$;
CREATE FUNCTION alkhoyool_private.workspace_of_kind(k text) RETURNS uuid LANGUAGE sql AS $$ SELECT '00000000-0000-4000-8000-000000000900'::uuid $$;
CREATE FUNCTION alkhoyool_private.app_user_id() RETURNS uuid LANGUAGE sql AS $$ SELECT nullif(current_setting('test.user', true), '')::uuid $$;
CREATE FUNCTION alkhoyool_private.require(ws uuid, k text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF coalesce(current_setting('test.manager', true), '') <> 'yes' THEN RAISE EXCEPTION 'Permission required: %', k USING ERRCODE = '42501'; END IF; END $$;
`);
await db.exec(readFileSync('supabase/migrations/20261011180000_alkhoyool_broadcast_tags.sql', 'utf8'));
await db.exec(readFileSync('supabase/migrations/20261011190000_alkhoyool_broadcast_groups.sql', 'utf8'));
await db.exec(readFileSync('supabase/migrations/20261011200000_alkhoyool_broadcast_contacts.sql', 'utf8'));
await db.exec(readFileSync('supabase/migrations/20261011223000_alkhoyool_broadcast_missing_list.sql', 'utf8'));
await db.exec(readFileSync('supabase/migrations/20261011234500_alkhoyool_broadcast_button_options.sql', 'utf8'));
await db.exec(readFileSync('supabase/migrations/20261012143000_alkhoyool_manychat_watch.sql', 'utf8'));
await db.exec(readFileSync('supabase/migrations/20261012213500_alkhoyool_broadcast_cap.sql', 'utf8'));
await db.exec(readFileSync('supabase/migrations/20261013093000_alkhoyool_broadcast_once.sql', 'utf8'));

const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const MANAGER = uuid(1), OTHER = uuid(2);
await db.query(`insert into users(id, name_ar, email) values ($1, 'مدير', 'm@example.test'), ($2, 'آخر', 'o@example.test')`, [MANAGER, OTHER]);
const model = async (name) => (await db.query('insert into models(name) values ($1) returning id', [name])).rows[0].id;
const M = { clients: await model('clients'), projects: await model('all_projects'), calls: await model('phone_calls'), appointments: await model('appointments') };
const PROJECT = (await db.query(`insert into records(model_id, data) values ($1, '{"project_name":"سما"}') returning id`, [M.projects])).rows[0].id;

// Clients 1..6 linked to WhatsApp contacts c1..c6; 7 retired; 8 without a contact; 9 linked to a non-WhatsApp contact.
const C = {};
for (let i = 1; i <= 9; i++) {
  C[i] = (await db.query('insert into records(model_id, data) values ($1, $2) returning id',
    [M.clients, { client_name: `عميل ${i}`, ...(i === 8 ? { phone_number: '0550000008' } : {}), ...(i === 7 ? { is_retired: true } : {}) }])).rows[0].id;
  if (i !== 8) {
    await db.query(`insert into alkhoyool_manychat_contacts values ('1569714', $1, $2, null, $3)`, [`c${i}`, `C${i}`, i === 9 ? null : `9665000000${i}`]);
    await db.query(`insert into alkhoyool_manychat_client_links(account_id, contact_id, client_id) values ('1569714', $1, $2)`, [`c${i}`, C[i]]);
  }
}
const as = async (user, manager, fn) => {
  await db.query(`select set_config('test.user', $1, false), set_config('test.manager', $2, false)`, [user ?? '', manager ? 'yes' : 'no']);
  return fn();
};
const rpc = async (sql, params) => (await db.query(sql, params)).rows[0];
const results = [];
const check = async (name, fn) => { await fn(); results.push(name); console.log('ok -', name); };
const allClients = Object.values(C);

await check('only Sales managers create broadcasts', async () => {
  await assert.rejects(as(OTHER, false, () => rpc(`select public.alk_broadcast_create($1,'قدامى',null,null,$2,'{}',0) r`, [uuid(50), allClients])), /Permission required/);
});

const B1 = uuid(51);
let summary;
await check('the audience is frozen to linked WhatsApp contacts of real, active clients', async () => {
  summary = (await as(MANAGER, true, () => rpc(`select public.alk_broadcast_create($1,'  سما   قدامى ',$2,'أول بث',$3,'{"search":"x"}',0) r`, [B1, PROJECT, allClients]))).r;
  assert.match(summary.tag_name, /^BC-\d{4}-\d{2}-\d{2}-سما قدامى$/);
  assert.equal(summary.client_count, 8); // 9 minus the retired one
  assert.equal(summary.recipient_count, 6); // c1..c6 (8 has no contact, 9 has no WhatsApp)
  assert.equal(summary.unreachable_count, 2);
  assert.equal(summary.project_name, 'سما');
  assert.equal(summary.progress.remaining, 6);
});

await check('the same press returns the same broadcast; the same tag name is refused', async () => {
  const again = (await as(MANAGER, true, () => rpc(`select public.alk_broadcast_create($1,'سما قدامى',null,null,$2,'{}',0) r`, [B1, allClients]))).r;
  assert.equal(again.id, B1);
  await assert.rejects(as(MANAGER, true, () => rpc(`select public.alk_broadcast_create($1,'سما قدامى',null,null,$2,'{}',0) r`, [uuid(52), allClients])), /tag_exists/);
  await assert.rejects(as(MANAGER, true, () => rpc(`select public.alk_broadcast_create($1,'a,b',null,null,$2,'{}',0) r`, [uuid(53), allClients])), /invalid_label/);
});

await check('claim, finish, retry and complete', async () => {
  const begun = (await as(MANAGER, true, () => rpc(`select public.alk_broadcast_begin($1) r`, [B1]))).r;
  assert.equal(begun.status, 'tagging');
  await rpc(`select public.alk_broadcast_set_tag($1, 98500001)`, [B1]);
  const first = (await db.query(`select contact_id from public.alk_broadcast_claim($1, 4)`, [B1])).rows.map((r) => r.contact_id);
  assert.deepEqual(first.sort(), ['c1', 'c2', 'c3', 'c4']);
  let p = (await rpc(`select public.alk_broadcast_finish($1, $2, null) r`, [B1, JSON.stringify([
    { contact_id: 'c1', ok: true }, { contact_id: 'c2', ok: true }, { contact_id: 'c3', ok: false, retry: true, error: 'rate limited' },
    { contact_id: 'c4', ok: false, retry: false, error: 'Subscriber not found' }])])).r;
  assert.equal(p.tagged, 2); assert.equal(p.failed, 1); assert.equal(p.remaining, 3);
  const second = (await db.query(`select contact_id from public.alk_broadcast_claim($1, 10)`, [B1])).rows.map((r) => r.contact_id);
  assert.deepEqual(second.sort(), ['c3', 'c5', 'c6']);
  p = (await rpc(`select public.alk_broadcast_finish($1, $2, null) r`, [B1, JSON.stringify(second.map((c) => ({ contact_id: c, ok: true })))])).r;
  assert.equal(p.status, 'tagged'); assert.equal(p.tagged, 5); assert.equal(p.failed, 1); assert.equal(p.remaining, 0);
  await assert.rejects(as(MANAGER, true, () => rpc(`select public.alk_broadcast_delete($1)`, [B1])), /not_deletable/);
});

await check('recent recipients are skipped when asked', async () => {
  const s = (await as(MANAGER, true, () => rpc(`select public.alk_broadcast_create($1,'جدد',null,null,$2,'{}',7) r`, [uuid(54), allClients]))).r;
  assert.equal(s.skipped_recent, 5); // c1,c2,c3,c5,c6 were tagged; c4 failed so it stays
  assert.equal(s.recipient_count, 1);
  await as(MANAGER, true, () => rpc(`select public.alk_broadcast_delete($1)`, [uuid(54)]));
  assert.equal((await rpc(`select count(*)::int n from public.alk_broadcasts where id = $1`, [uuid(54)])).n, 0);
});

await check('results: tap on the broadcast message, typed reply, sales request, call, appointment, nothing', async () => {
  const t0 = new Date(Date.now() + 60_000); // the broadcast goes out after tagging
  const at = (min) => new Date(t0.getTime() + min * 60_000).toISOString();
  const template = (contact, mid, min) => db.query(`insert into alkhoyool_manychat_items values ('1569714',$1,'message','out',1,$2,'نعلن لك',$3)`, [contact, at(min),
    { sourceId: mid, model: { type: 'template', content: { name: 'samma_oldcst_2' }, keyboard: [{ caption: 'بيانات المشروع' }, { caption: 'تحدث مع المبيعات' }] } }]);
  const inbound = (contact, min, text, reply) => db.query(`insert into alkhoyool_manychat_items values ('1569714',$1,'message','in',2,$2,$3,$4)`, [contact, at(min), text,
    { model: { type: 'text', ...(reply ? { reply } : {}) } }]);
  // c1: taps "بيانات المشروع", then picks from the bot list, then types.
  await template('c1', 'm1', 0); await inbound('c1', 2, 'بيانات المشروع', { _mid: 'm1', type: 'template' });
  await inbound('c1', 3, 'سما', { _mid: 'bot-list' }); await inbound('c1', 9, 'كم السعر؟');
  // c2: taps sales; a sales request follows; books an appointment.
  await template('c2', 'm2', 0); await inbound('c2', 5, 'تحدث مع المبيعات', { _mid: 'm2', type: 'template' });
  await db.query(`insert into alk_sales_requests values ($1, 'c2', $2)`, [C[2], at(5)]);
  await db.query(`insert into records(model_id, data, created_at) values ($1, $2, $3)`, [M.appointments, { client_id: C[2] }, at(60)]);
  // c3: never reacts in WhatsApp but calls us.
  await db.query(`insert into records(model_id, data) values ($1, $2)`, [M.calls, { client_link: [C[3]], direction: 'inbound', call_time: at(30) }]);
  // c5: received, nothing. c6: a reply to an older message (before the broadcast) does not count.
  await template('c5', 'm5', 0); await inbound('c6', -600, 'قديم', { _mid: 'old' });
  const r = (await as(MANAGER, true, () => rpc(`select public.alk_broadcast_report($1) r`, [B1]))).r;
  const byContact = Object.fromEntries(r.recipients.map((x) => [x.contact_id, x]));
  assert.equal(byContact.c1.tapped, 'بيانات المشروع'); assert.equal(byContact.c1.bot_replies, 1); assert.equal(byContact.c1.typed, 1);
  assert.equal(byContact.c2.tapped, 'تحدث مع المبيعات'); assert.equal(byContact.c2.sales_request, true); assert.equal(byContact.c2.appointment, true);
  assert.equal(byContact.c3.called, true); assert.equal(byContact.c3.tapped, null);
  assert.equal(byContact.c5.sent_at !== null, true); assert.equal(byContact.c5.tapped, null);
  assert.equal(byContact.c6.typed + byContact.c6.bot_replies, 0);
  const t = r.totals;
  assert.equal(t.recipients, 6); assert.equal(t.tagged, 5); assert.equal(t.failed, 1);
  assert.equal(t.tapped, 2); assert.equal(t.typed, 1); assert.equal(t.sales_requests, 1); assert.equal(t.called, 1); assert.equal(t.appointments, 1);
  assert.equal(t.nothing, 2); // c5 and c6 (c4 failed to tag)
  assert.deepEqual(t.buttons.map((b) => b.caption).sort(), ['بيانات المشروع', 'تحدث مع المبيعات']);
  assert.deepEqual(t.templates, ['samma_oldcst_2']);
  assert.deepEqual(t.button_options, ['بيانات المشروع', 'تحدث مع المبيعات']); // template order, untapped ones included
  const sales = t.buttons.find((b) => b.caption === 'تحدث مع المبيعات');
  assert.deepEqual([sales.count, sales.sales_requests, sales.appointments, sales.typed], [1, 1, 1, 0]);
  const info = t.buttons.find((b) => b.caption === 'بيانات المشروع');
  assert.deepEqual([info.count, info.typed, info.bot], [1, 1, 1]);
  assert.equal(r.recipients[0].contact_id, 'c2'); // most valuable outcome first
  const list = (await as(MANAGER, true, () => rpc(`select public.alk_broadcasts_list() r`))).r;
  assert.equal(list.length, 1); assert.equal(list[0].totals.tapped, 2);
});

await check('reports need the same permission', async () => {
  await assert.rejects(as(OTHER, false, () => rpc(`select public.alk_broadcast_report($1) r`, [B1])), /Permission required/);
  await assert.rejects(as(OTHER, false, () => rpc(`select public.alk_broadcasts_list() r`)), /Permission required/);
});

await check('an audience splits into groups of the chosen size, each with its own tag', async () => {
  const S = uuid(60);
  // Six fresh clients (everyone above is already in a broadcast, and nobody gets two).
  const fresh = [];
  for (let i = 1; i <= 6; i++) {
    const id = (await db.query('insert into records(model_id, data) values ($1, $2) returning id', [M.clients, { client_name: `جديد ${i}` }])).rows[0].id;
    await db.query(`insert into alkhoyool_manychat_contacts(account_id, contact_id, display_name, whatsapp_id) values ('1569714', $1, $2, $3)`, [`9${i}`, `F${i}`, `96655000009${i}`]);
    await db.query(`insert into alkhoyool_manychat_client_links(account_id, contact_id, client_id) values ('1569714', $1, $2)`, [`9${i}`, id]);
    fresh.push(id);
  }
  const created = (await as(MANAGER, true, () => rpc(`select public.alk_broadcast_create($1,'تقسيم',null,null,$2,'{}',0) r`, [S, fresh]))).r;
  assert.equal(created.recipient_count, 6);
  const groups = (await as(MANAGER, true, () => rpc(`select public.alk_broadcast_split($1, 4) r`, [S]))).r;
  assert.deepEqual(groups.map((g) => [g.series_index, g.series_count, g.recipient_count]), [[1, 2, 4], [2, 2, 2]]);
  assert.match(groups[0].tag_name, /-تقسيم-1$/); assert.match(groups[1].tag_name, /-تقسيم-2$/);
  const members = (await db.query(`select contact_id, count(*)::int n from alk_broadcast_recipients r join alk_broadcasts b on b.id = r.broadcast_id
    where b.series_id = $1 group by 1`, [S])).rows;
  assert.equal(members.length, 6); assert.ok(members.every((m) => m.n === 1));
  const again = (await as(MANAGER, true, () => rpc(`select public.alk_broadcast_split($1, 2) r`, [S]))).r;
  assert.deepEqual(again.map((g) => g.id), groups.map((g) => g.id));
  // A group is a normal broadcast: it can be deleted on its own before tagging.
  await as(MANAGER, true, () => rpc(`select public.alk_broadcast_delete($1)`, [groups[1].id]));
  await assert.rejects(as(MANAGER, true, () => rpc(`select public.alk_broadcast_split($1, 2) r`, [B1])), /not_splittable/);
  await assert.rejects(as(OTHER, false, () => rpc(`select public.alk_broadcast_split($1, 2) r`, [uuid(61)])), /Permission required/);
});

await check('clients without a ManyChat contact are recorded, created, linked and added to the broadcast', async () => {
  const recorded = (await as(MANAGER, true, () => rpc(`select public.alk_broadcast_missing_record($1, $2) r`, [B1, allClients]))).r;
  assert.deepEqual([recorded.missing.recorded, recorded.missing.pending, recorded.missing.no_phone], [2, 1, 1]); // 8 has a phone; 9 has none
  await as(MANAGER, true, () => rpc(`select public.alk_broadcast_missing_record($1, $2) r`, [B1, allClients])); // repeat: no duplicates
  await assert.rejects(as(OTHER, false, () => rpc(`select public.alk_broadcast_missing_begin($1) r`, [B1])), /Permission required/);
  const claimed = (await db.query(`select * from public.alk_broadcast_missing_claim($1, 10)`, [B1])).rows;
  assert.deepEqual(claimed.map((c) => [c.client_id, c.phone, c.name]), [[C[8], '966550000008', 'عميل 8']]);
  const after = (await rpc(`select public.alk_broadcast_missing_finish($1, $2) r`, [B1, JSON.stringify([{ client_id: C[8], ok: true, contact_id: '777' }])])).r;
  assert.equal(after.missing.created, 1); assert.equal(after.recipient_count, 7);
  assert.equal(after.status, 'tagging'); // already tagged: the new recipient still needs the tag
  assert.equal(after.progress.remaining, 1);
  const link = (await db.query(`select client_id from alkhoyool_manychat_client_links where contact_id = '777'`)).rows[0];
  assert.equal(link.client_id, C[8]);
  assert.equal((await db.query(`select whatsapp_id from alkhoyool_manychat_contacts where contact_id = '777'`)).rows[0].whatsapp_id, '966550000008');
});

await check('clients not added are listed with the reason, and retried after their number is fixed', async () => {
  // Client 9 is recorded with no phone; give it a 13-digit number (one digit too many).
  await db.query(`update records set data = data || '{"phone_number":"05500000099"}' where id = $1`, [C[9]]);
  let s = (await as(MANAGER, true, () => rpc(`select public.alk_broadcast_missing_retry($1) r`, [B1]))).r;
  assert.equal(s.missing.no_phone, 1); assert.equal(s.missing.pending, 0); // never sent to ManyChat
  const list = (await as(MANAGER, true, () => rpc(`select public.alk_broadcast_missing_list($1) r`, [B1]))).r;
  assert.equal(list.length, 1);
  assert.equal(list[0].client_id, C[9]); assert.equal(list[0].phone, '05500000099'); assert.match(list[0].reason, /Wrong phone number/);
  await db.query(`update records set data = data || '{"phone_number":"0550000009"}' where id = $1`, [C[9]]);
  s = (await as(MANAGER, true, () => rpc(`select public.alk_broadcast_missing_retry($1) r`, [B1]))).r;
  assert.equal(s.missing.pending, 1); assert.equal(s.missing.no_phone, 0);
  await assert.rejects(as(OTHER, false, () => rpc(`select public.alk_broadcast_missing_list($1) r`, [B1])), /Permission required/);
});

await check('contacts the app created are watched by the collector, and recent recipients it never read join them', async () => {
  // Contact 777 was created for B1 above; c1..c6 are B1 recipients the collector has never read.
  const due = (await db.query(`select contact_id from public.alk_manychat_watch_due(20)`)).rows.map((r) => r.contact_id).sort();
  assert.ok(due.includes('777'));
  const reasons = Object.fromEntries((await db.query(`select contact_id, reason from alk_manychat_watch`)).rows.map((r) => [r.contact_id, r.reason]));
  assert.equal(reasons['777'], 'created_by_app');
  await db.query(`select public.alk_manychat_watch_checked('777')`);
  const again = (await db.query(`select contact_id from public.alk_manychat_watch_due(20)`)).rows.map((r) => r.contact_id);
  assert.ok(!again.includes('777')); // checked: not due for 30 minutes
});

await check('a cap keeps a random sample; nobody ever gets a second broadcast', async () => {
  const fresh = [];
  for (let i = 1; i <= 6; i++) {
    const id = (await db.query('insert into records(model_id, data) values ($1, $2) returning id', [M.clients, { client_name: `محدود ${i}` }])).rows[0].id;
    await db.query(`insert into alkhoyool_manychat_contacts(account_id, contact_id, display_name, whatsapp_id) values ('1569714', $1, $2, $3)`, [`8${i}`, `G${i}`, `96655000008${i}`]);
    await db.query(`insert into alkhoyool_manychat_client_links(account_id, contact_id, client_id) values ('1569714', $1, $2)`, [`8${i}`, id]);
    fresh.push(id);
  }
  // Fresh clients plus everyone already used above: only the fresh ones are free.
  const s = (await as(MANAGER, true, () => rpc(`select public.alk_broadcast_create($1,'محدود',null,null,$2,'{}',0,4) r`, [uuid(70), [...fresh, ...allClients]]))).r;
  assert.equal(s.skipped_recent, 6); // c1, c2, c3, c5, c6 (tagged) and 777 (prepared); c4's tag failed, so it is free
  assert.equal(s.recipient_count, 4); assert.equal(s.cap_limit, 4); assert.equal(s.capped_out, 3); // 7 free, 4 kept
  const again = (await as(MANAGER, true, () => rpc(`select public.alk_broadcast_create($1,'محدود',null,null,$2,'{}',0,4) r`, [uuid(70), fresh]))).r;
  assert.equal(again.id, uuid(70)); // the same press returns the same broadcast
  // Tomorrow, the same clients again: the 4 already in a broadcast are left out, the 3 left over are free.
  const next = (await as(MANAGER, true, () => rpc(`select public.alk_broadcast_create($1,'محدود-2',null,null,$2,'{}',0) r`, [uuid(73), [...fresh, ...allClients]]))).r;
  assert.equal(next.recipient_count, 3); assert.equal(next.skipped_recent, 10);
  await assert.rejects(as(MANAGER, true, () => rpc(`select public.alk_broadcast_create($1,'محدود-3',null,null,$2,'{}',0) r`, [uuid(74), fresh])), /audience_empty/);
  // The guard holds for every path: a direct insert for someone already in a broadcast is dropped.
  await db.query(`insert into alk_broadcast_recipients(broadcast_id, contact_id, client_id) values ($1, 'c1', $2)`, [uuid(73), C[1]]);
  assert.equal((await db.query(`select count(*)::int n from alk_broadcast_recipients where broadcast_id = $1 and contact_id = 'c1'`, [uuid(73)])).rows[0].n, 0);
  await assert.rejects(as(MANAGER, true, () => rpc(`select public.alk_broadcast_create($1,'خطأ',null,null,$2,'{}',0,0) r`, [uuid(71), allClients])), /invalid_max/);
  // The old 7-argument call still works, without a cap.
  const solo = (await db.query('insert into records(model_id, data) values ($1, $2) returning id', [M.clients, { client_name: 'وحيد' }])).rows[0].id;
  await db.query(`insert into alkhoyool_manychat_contacts(account_id, contact_id, display_name, whatsapp_id) values ('1569714', '71', 'S', '966550000071')`);
  await db.query(`insert into alkhoyool_manychat_client_links(account_id, contact_id, client_id) values ('1569714', '71', $1)`, [solo]);
  const old = (await as(MANAGER, true, () => rpc(`select public.alk_broadcast_create($1,'قديم',null,null,$2,'{}',0) r`, [uuid(72), [solo]]))).r;
  assert.equal(old.cap_limit, null); assert.equal(old.capped_out, 0);
});

await check('stored results are recalculated after a broadcast changes', async () => {
  await db.query(`update alk_broadcasts set totals = '{"tagged":54}', totals_at = now(), status = 'tagging' where id = $1`, [uuid(73)]);
  await db.query(`update alk_broadcasts set status = 'tagged' where id = $1`, [uuid(73)]); // tagging finished
  assert.equal((await db.query(`select totals_at from alk_broadcasts where id = $1`, [uuid(73)])).rows[0].totals_at, null);
  const list = (await as(MANAGER, true, () => rpc(`select public.alk_broadcasts_list() r`))).r;
  assert.equal(list.find((b) => b.id === uuid(73)).totals.tagged, 0); // recalculated, not the stale 54
});

console.log(`\n${results.length} broadcast database checks passed.`);

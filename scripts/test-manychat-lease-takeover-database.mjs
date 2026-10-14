// Local PGlite checks for 20261014120000 (owner, 2026-10-14): a worker may
// take over the ManyChat browser lease only when its holder has not renewed
// for 25 minutes, never over a half-sent reply, and every takeover raises a
// system alert. Loads the reviewed reply migration and this one. Synthetic data.
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';

const db = new PGlite();
await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;
CREATE SCHEMA auth; CREATE SCHEMA alkhoyool_private;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.uid',true),'')::uuid $$;
CREATE FUNCTION alkhoyool_private.is_foundation_administrator() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
GRANT USAGE ON SCHEMA auth, public, alkhoyool_private TO authenticated, service_role;
CREATE TABLE public.alkhoyool_manychat_contacts(account_id text, contact_id text, whatsapp_id text, profile jsonb, PRIMARY KEY(account_id, contact_id));
CREATE SEQUENCE public.system_alerts_id_seq;
CREATE TABLE public.system_alerts(id bigint PRIMARY KEY DEFAULT nextval('system_alerts_id_seq'), kind text NOT NULL, severity text NOT NULL DEFAULT 'warning',
  detail jsonb NOT NULL DEFAULT '{}', created_at timestamptz NOT NULL DEFAULT now(), resolved_at timestamptz);
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO anon, authenticated, service_role;`);
const dir = new URL('../supabase/migrations/', import.meta.url);
const file = (suffix) => readFileSync(new URL(readdirSync(dir).find((n) => n.endsWith(suffix)), dir), 'utf8');
await db.exec(file('_alkhoyool_manychat_replies.sql'));
await db.exec(file('_alkhoyool_manychat_lease_takeover.sql'));

const A = '20000000-0000-4000-8000-00000000000a', B = '20000000-0000-4000-8000-00000000000b';
// Workers call the lease as the service role; fixtures are set up as the owner.
const lease = async (token, action) => {
  await db.exec('SET ROLE service_role');
  try { return (await db.query(`SELECT public.alkhoyool_manychat_browser_lease($1, $2) v`, [token, action])).rows[0].v; } finally { await db.exec('RESET ROLE'); }
};
const age = async (minutes) => db.query(`UPDATE public.alkhoyool_manychat_browser_lease SET heartbeat_at = now() - make_interval(mins => $1)`, [minutes]);
const holder = async () => (await db.query(`SELECT owner_token FROM public.alkhoyool_manychat_browser_lease`)).rows[0].owner_token;
const alerts = async () => (await db.query(`SELECT count(*)::int n FROM public.system_alerts WHERE kind = 'manychat_browser_lease_takeover'`)).rows[0].n;
let passed = 0;
const check = async (name, body) => { await body(); passed++; console.log('PASS ' + name); };
await check('a live holder keeps the lease; another worker is refused', async () => {
  assert.equal(await lease(A, 'acquire'), true);
  assert.equal(await lease(B, 'acquire'), false);
  await age(24);
  assert.equal(await lease(B, 'acquire'), false, '24 minutes is still alive (a browser session lasts up to 20)');
  assert.equal(await holder(), A);
  assert.equal(await lease(A, 'renew'), true);
});

await check('a holder silent for 25 minutes is taken over, with an alert; the old token is no longer the holder', async () => {
  await age(26);
  assert.equal(await lease(B, 'acquire'), true);
  assert.equal(await holder(), B);
  assert.equal(await alerts(), 1);
  assert.equal(await lease(A, 'renew'), false);
  assert.equal(await lease(A, 'release'), false, 'the old holder cannot free the new lease');
  assert.equal(await lease(B, 'acquire'), true, 'the holder re-acquires its own lease');
  assert.equal(await alerts(), 1, 're-acquiring is not a takeover');
  assert.equal(await lease(B, 'release'), true);
});

await check('never over a half-sent reply: a stale holder with an attempt in flight keeps the lease', async () => {
  assert.equal(await lease(A, 'acquire'), true);
  await db.exec(`INSERT INTO public.alkhoyool_manychat_contacts VALUES ('1569714', '123', '966500000001', '{}')`);
  await db.query(`INSERT INTO public.alkhoyool_manychat_reply_outbox(request_id, contact_id, actor_id, recipient_wa_id, text_content, state, attempts, worker_token)
    VALUES (gen_random_uuid(), '123', gen_random_uuid(), '966500000001', 'synthetic reply', 'attempting', 1, $1)`, [A]);
  await age(60);
  assert.equal(await lease(B, 'acquire'), false);
  assert.equal(await holder(), A);
  assert.equal(await alerts(), 1);
});

console.log(`\n${passed} ManyChat lease takeover checks passed (synthetic data).`);

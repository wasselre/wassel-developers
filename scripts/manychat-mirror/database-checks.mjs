import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const db = new PGlite();
await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;
CREATE SCHEMA auth; CREATE SCHEMA alkhoyool_private;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.uid',true),'')::uuid $$;
CREATE FUNCTION alkhoyool_private.is_foundation_administrator() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT auth.uid()='00000000-0000-4000-8000-000000000001'::uuid $$;
GRANT USAGE ON SCHEMA public,auth,alkhoyool_private TO authenticated,service_role;`);
// Model broad platform default privileges, so the migration must narrow them
// rather than accidentally retaining DELETE/TRUNCATE from table creation.
await db.exec('ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO service_role');
await db.exec(readFileSync('supabase/migrations/20261007120512_alkhoyool_manychat_read_mirror.sql', 'utf8'));
let checks = 0;
const verify = async (name, action) => { await action(); checks++; console.log('PASS ' + name); };
try {
  await db.exec('SET ROLE service_role');
  await verify('service writer can insert only the bound account', async () => {
    await db.exec(`INSERT INTO alkhoyool_manychat_contacts(account_id,contact_id,display_name) VALUES('1569714','123','Synthetic');`);
    await assert.rejects(db.exec(`INSERT INTO alkhoyool_manychat_contacts(account_id,contact_id) VALUES('999','123')`), /check constraint/);
  });
  await verify('historical import stays outside operational ingest', async () => {
    await db.exec(`INSERT INTO alkhoyool_manychat_items(account_id,contact_id,channel,source_key,item_kind,source_event_id,sort_id,occurred_at,payload)
      VALUES('1569714','123','whatsapp','fixture','message','1',1,'2026-10-07T00:00:00Z','{}');`);
    const { rows } = await db.query(`SELECT count(*)::integer n FROM pg_trigger WHERE NOT tgisinternal AND tgrelid IN ('alkhoyool_manychat_contacts'::regclass,'alkhoyool_manychat_items'::regclass,'alkhoyool_manychat_sync'::regclass)`);
    assert.equal(rows[0].n, 0);
  });
  await verify('source IDs deduplicate writes without merging identical content', async () => {
    await db.exec(`INSERT INTO alkhoyool_manychat_items(account_id,contact_id,channel,source_key,item_kind,source_event_id,sort_id,occurred_at,payload)
      VALUES('1569714','123','whatsapp','fixture','message','1',1,'2026-10-07T00:00:00Z','{}') ON CONFLICT DO NOTHING;`);
    assert.equal((await db.query('SELECT count(*)::integer n FROM alkhoyool_manychat_items')).rows[0].n, 1);
  });
  await verify('server writer cannot delete or truncate the mirror', async () => {
    for (const table of ['contacts', 'items', 'sync']) {
      await assert.rejects(db.exec(`DELETE FROM alkhoyool_manychat_${table}`), /permission denied/);
      await assert.rejects(db.exec(`TRUNCATE alkhoyool_manychat_${table}`), /permission denied/);
    }
  });
  await db.exec('RESET ROLE; SET ROLE anon');
  await verify('anonymous access is denied', async () => {
    for (const table of ['contacts', 'items', 'sync']) await assert.rejects(db.query(`SELECT * FROM alkhoyool_manychat_${table}`), /permission denied/);
  });
  await db.exec("RESET ROLE; SET ROLE authenticated; SELECT set_config('test.uid','00000000-0000-4000-8000-000000000002',false)");
  await verify('another authenticated user cannot read customer data', async () => {
    assert.equal((await db.query('SELECT * FROM alkhoyool_manychat_contacts')).rows.length, 0);
    assert.equal((await db.query('SELECT * FROM alkhoyool_manychat_items')).rows.length, 0);
  });
  await db.exec("SELECT set_config('test.uid','00000000-0000-4000-8000-000000000001',false)");
  await verify('approved administrator can read but cannot alter mirror rows', async () => {
    assert.equal((await db.query('SELECT * FROM alkhoyool_manychat_contacts')).rows.length, 1);
    assert.equal((await db.query('SELECT * FROM alkhoyool_manychat_items')).rows.length, 1);
    await assert.rejects(db.exec("UPDATE alkhoyool_manychat_contacts SET display_name='Forged'"), /permission denied/);
    await assert.rejects(db.exec('DELETE FROM alkhoyool_manychat_items'), /permission denied/);
  });
  console.log(`${checks} ManyChat database checks passed; synthetic local data only.`);
} finally { await db.close(); }

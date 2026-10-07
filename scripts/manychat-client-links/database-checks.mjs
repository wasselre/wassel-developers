import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const migration = readFileSync('supabase/migrations/20261007154008_alkhoyool_manychat_client_links.sql', 'utf8');
const db = new PGlite();
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
let checks = 0;
const verify = async (name, run) => { await run(); checks++; console.log('PASS ' + name); };
try {
  await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;
    CREATE SCHEMA auth; CREATE SCHEMA alkhoyool_private;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.uid',true),'')::uuid $$;
    CREATE FUNCTION alkhoyool_private.is_foundation_administrator() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT auth.uid()='${id(99)}'::uuid $$;
    GRANT USAGE ON SCHEMA public,auth,alkhoyool_private TO authenticated,service_role;
    CREATE TABLE models(id uuid PRIMARY KEY,name text);
    CREATE TABLE records(id uuid PRIMARY KEY,model_id uuid REFERENCES models(id),data jsonb);
    GRANT SELECT ON models,records TO authenticated,service_role;
    ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon,authenticated,service_role;`);
  await db.exec(readFileSync('supabase/migrations/20261007145622_alkhoyool_manychat_read_mirror.sql', 'utf8'));
  await db.query('INSERT INTO models VALUES($1,$2),($3,$4)', [id(90), 'clients', id(91), 'projects']);
  const clients = [[1, '+966 55 444 6109'], [2, '+965 98708727'], [3, '0551234567'], [4, '966551234567']];
  for (const [n, phone] of clients) await db.query('INSERT INTO records VALUES($1,$2,$3)', [id(n),id(90),JSON.stringify({phone_number:phone})]);
  await db.query('INSERT INTO records VALUES($1,$2,$3)', [id(5),id(91),'{}']);
  const contacts = [['1', null, '966554446109'], ['2', null, '0096598708727'], ['3', null, '966551234567'],
    ['4', null, '966500000009'], ['5', '966554446109', '96598708727'], ['6', null, '1234'],
    ['7', '٠٥٥٤٤٤٦١٠٩', '966554446109'], ['8', null, '554446109']];
  for (const [n, phone, wid] of contacts) await db.query('INSERT INTO alkhoyool_manychat_contacts(account_id,contact_id,phone,whatsapp_id) VALUES($1,$2,$3,$4)', ['1569714',n,phone,wid]);
  await db.exec(migration);
  await verify('malformed long phone values cannot block the backfill', async () => {
    assert.equal((await db.query("SELECT alkhoyool_private.manychat_client_phone('012345678901234') phone")).rows[0].phone,null);
  });
  await verify('backfill links only unambiguous full phones, including local/Arabic/international formats', async () => {
    const { rows } = await db.query('SELECT contact_id,client_id FROM alkhoyool_manychat_client_links ORDER BY contact_id');
    assert.deepEqual(rows.map(r=>[r.contact_id,r.client_id]), [['1',id(1)],['2',id(2)],['7',id(1)],['8',id(1)]]);
  });
  await verify('duplicate clients, conflicting source phones and unmatched contacts stay unlinked', async () => {
    assert.equal((await db.query("SELECT count(*)::integer n FROM alkhoyool_manychat_client_links WHERE contact_id IN ('3','4','5','6')")).rows[0].n,0);
  });
  await verify('re-running backfill preserves link rows and timestamps', async () => {
    const before = (await db.query('SELECT * FROM alkhoyool_manychat_client_links ORDER BY contact_id')).rows;
    await db.exec(migration.slice(migration.indexOf('WITH client_phones AS MATERIALIZED')));
    assert.deepEqual((await db.query('SELECT * FROM alkhoyool_manychat_client_links ORDER BY contact_id')).rows,before);
  });
  await verify('refreshing a source profile does not erase the CRM link', async () => {
    await db.exec("UPDATE alkhoyool_manychat_contacts SET profile='{}',display_name='Refreshed' WHERE contact_id='1'");
    assert.equal((await db.query("SELECT client_id FROM alkhoyool_manychat_client_links WHERE contact_id='1'")).rows[0].client_id,id(1));
  });
  await db.exec('SET ROLE service_role');
  await verify('server cannot link a non-client record or another ManyChat account', async () => {
    await assert.rejects(db.query("INSERT INTO alkhoyool_manychat_client_links VALUES('1569714','4',$1,'966500000009','exact_normalized_phone',now())",[id(5)]), /clients record/);
    await assert.rejects(db.query("INSERT INTO alkhoyool_manychat_client_links VALUES('999','4',$1,'966500000009','exact_normalized_phone',now())",[id(1)]), /check constraint/);
  });
  await verify('server cannot delete or truncate links', async () => {
    await assert.rejects(db.exec('DELETE FROM alkhoyool_manychat_client_links'),/permission denied/);
    await assert.rejects(db.exec('TRUNCATE alkhoyool_manychat_client_links'),/permission denied/);
  });
  await db.exec('RESET ROLE; SET ROLE anon');
  await verify('anonymous access and helper execution are denied', async () => {
    await assert.rejects(db.query('SELECT * FROM alkhoyool_manychat_client_links'),/permission denied/);
    await assert.rejects(db.query("SELECT alkhoyool_private.manychat_client_phone('123456789')"),/permission denied/);
  });
  await db.exec(`RESET ROLE; SET ROLE authenticated; SELECT set_config('test.uid','${id(98)}',false)`);
  await verify('another signed-in user sees no link rows', async () => {
    assert.equal((await db.query('SELECT * FROM alkhoyool_manychat_client_links')).rows.length,0);
  });
  await db.exec(`SELECT set_config('test.uid','${id(99)}',false)`);
  await verify('administrator reads links but cannot mutate them', async () => {
    assert.equal((await db.query('SELECT * FROM alkhoyool_manychat_client_links')).rows.length,4);
    for (const sql of ['UPDATE alkhoyool_manychat_client_links SET client_id=client_id','DELETE FROM alkhoyool_manychat_client_links',"INSERT INTO alkhoyool_manychat_client_links VALUES('1569714','4',NULL,'966500000009','exact_normalized_phone',now())"]) await assert.rejects(db.exec(sql),/permission denied/);
  });
  await db.exec('RESET ROLE');
  await verify('deleting a client removes only its links and retains source contacts/history', async () => {
    await db.exec(`DELETE FROM records WHERE id='${id(1)}'`);
    assert.equal((await db.query('SELECT count(*)::integer n FROM alkhoyool_manychat_client_links')).rows[0].n,1);
    assert.equal((await db.query('SELECT count(*)::integer n FROM alkhoyool_manychat_contacts')).rows[0].n,8);
  });
  console.log(`${checks} client-link database checks passed; synthetic data only.`);
} finally { await db.close(); }

import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
const db = new PGlite();
await db.exec('CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS; ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon,authenticated,service_role;');
await db.exec(readFileSync(new URL('../../supabase/migrations/20261008101611_alkhoyool_manychat_cloud_collector.sql', import.meta.url), 'utf8'));
assert.equal((await db.query('select enabled from public.alkhoyool_manychat_collector')).rows[0].enabled, false);
for (const role of ['anon', 'authenticated']) {
  await db.exec('SET ROLE ' + role);
  await assert.rejects(db.query('select * from public.alkhoyool_manychat_collector'), /permission denied/);
  await assert.rejects(db.exec("update public.alkhoyool_manychat_collector set enabled=true"), /permission denied/);
  await db.exec('RESET ROLE');
}
await db.exec('SET ROLE service_role');
await db.exec("UPDATE public.alkhoyool_manychat_collector SET enabled=true, checkpoint='{\"version\":1,\"scanCursor\":null,\"scanActive\":true,\"pending\":[]}'");
await assert.rejects(db.exec('DELETE FROM public.alkhoyool_manychat_collector'), /permission denied/);
await assert.rejects(db.exec("INSERT INTO public.alkhoyool_manychat_collector(account_id) VALUES('999')"), /permission denied/);
await db.exec('RESET ROLE');
await assert.rejects(db.exec("UPDATE public.alkhoyool_manychat_collector SET checkpoint='{\"version\":2,\"pending\":[]}'"), /check constraint/);
await db.close();
console.log('Collector database: disabled baseline, browser denial, scoped service update, no delete/insert and checkpoint validation passed.');

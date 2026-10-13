// Level Zero migration release: rehearse all five migrations in one rolled-back
// transaction, then apply one version per transaction (with its
// schema_migrations row), then verify. Requires the release lock owned by this
// worktree. Never `supabase db push`: live history deliberately differs.
// Usage: node scripts/level-zero/release.mjs --dry-run | --apply | --verify
// Env: ALKHOYOOL_DB_PASSWORD (read from the foundation env file, never printed),
//      ALKHOYOOL_PG_MODULE (absolute path to a pg package), ALKHOYOOL_PG_CA (CA bundle).
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';

const mode = process.argv[2];
assert.ok(['--dry-run', '--apply', '--verify'].includes(mode), 'Use --dry-run, --apply or --verify');
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
const root = realpathSync(git('rev-parse', '--show-toplevel'));
const binding = JSON.parse(readFileSync(join(root, 'config/isolation.json'), 'utf8'));
assert.equal(binding.supabaseProjectRef, 'bcarvwvdwybriatohjoz');
assert.equal(binding.application, 'alkhoyool-os');
assert.equal(binding.externalActionsEnabled, false); assert.equal(binding.workersEnabled, false);
const owner = JSON.parse(readFileSync(join(root, '../../alkhoyool-sessions/.release.lock/owner.json'), 'utf8'));
assert.equal(realpathSync(owner.worktree).toLowerCase(), root.toLowerCase(), 'Release lock is not owned by this worktree');
assert.equal(git('status', '--porcelain'), '', 'Commit reviewed changes before a live release');

// Pending reviewed versions of this release, in apply order. Earlier releases
// (the five Level Zero migrations, 20261010200000 and 20261010200100, all
// 2026-10-10) are verified as already applied.
const FILES = [
  '20261013220000_alkhoyool_same_day_no_confirmation_call.sql',
];
// Live history reviewed before: applied without a file on main / deliberately unapplied.
const LIVE_ONLY = new Set(['20261006095900']);
const DEFERRED = new Set(['20261006060144']);

const migrations = FILES.map((file) => {
  const sql = readFileSync(join(root, 'supabase/migrations', file), 'utf8');
  // Each file is wrapped in one top-level BEGIN; … COMMIT; — the release controls the transaction.
  const lines = sql.split(/\r?\n/);
  const begin = lines.findIndex((l) => /^BEGIN;\s*$/.test(l));
  const commit = lines.findLastIndex((l) => /^COMMIT;\s*$/.test(l));
  assert.ok(begin >= 0 && commit > begin, `${file}: expected one top-level BEGIN/COMMIT`);
  assert.equal(lines.filter((l) => /^(BEGIN|COMMIT);\s*$/.test(l)).length, 2, `${file}: nested top-level transaction control`);
  const body = lines.filter((_, i) => i !== begin && i !== commit).join('\n');
  return { file, version: file.slice(0, 14), name: file.slice(15, -4), sql, body };
});

const env = readFileSync('D:/Claude/alkhoyool-os/.env.foundation', 'utf8');
const password = /^ALKHOYOOL_DB_PASSWORD=(.*)$/m.exec(env)?.[1]?.trim().replace(/^"|"$/g, '');
assert.ok(password, 'Database password missing');
const pgDir = process.env.ALKHOYOOL_PG_MODULE ?? 'C:/Users/rayan/AppData/Local/Temp/alkhoyool-sales-release/node_modules/pg';
const caPath = process.env.ALKHOYOOL_PG_CA ?? 'C:/Users/rayan/AppData/Local/Temp/alkhoyool-sales-release/supabase-ca.crt';
const pg = createRequire(import.meta.url)(pgDir);
const client = new pg.Client({
  host: 'aws-0-ap-southeast-2.pooler.supabase.com', port: 5432, database: 'postgres',
  user: `postgres.${binding.supabaseProjectRef}`, password,
  ssl: { ca: readFileSync(caPath, 'utf8'), rejectUnauthorized: true },
  keepAlive: true, keepAliveInitialDelayMillis: 10000,
});
await client.connect();
const q = async (text, values) => (await client.query(text, values)).rows;
const guard = `SET LOCAL statement_timeout='120s'; SET LOCAL lock_timeout='15s'; SET LOCAL idle_in_transaction_session_timeout='180s';`;

try {
  const history = await q(`SELECT version, name, md5(array_to_string(statements,'')) AS digest FROM supabase_migrations.schema_migrations ORDER BY version`);
  const local = new Set(readdirSync(join(root, 'supabase/migrations')).filter((p) => p.endsWith('.sql')).map((p) => p.slice(0, 14)));
  for (const row of history) assert.ok(local.has(row.version) || LIVE_ONLY.has(row.version), 'Live migration missing from source: ' + row.version);
  for (const v of local) {
    const applied = history.some((r) => r.version === v);
    if (!applied) assert.ok(DEFERRED.has(v) || FILES.some((f) => f.startsWith(v)), 'Unexpected pending migration ' + v);
  }
  const appliedOf = (m) => history.find((r) => r.version === m.version);

  if (mode === '--dry-run') {
    for (const m of migrations) assert.equal(appliedOf(m), undefined, `${m.version} already applied; never replay it`);
    const started = Date.now();
    await client.query('BEGIN');
    try {
      await client.query(guard);
      for (const m of migrations) {
        const t = Date.now();
        await client.query(m.body);
        await client.query('SET CONSTRAINTS ALL IMMEDIATE');
        console.log(`dry-run ok ${m.version} ${m.name} (${Date.now() - t} ms)`);
      }
      const checks = await q(`SELECT
        (SELECT count(*) FROM public.alk_shifts) AS shifts,
        (SELECT settings->'capture'->>'enabled' FROM public.alk_workspaces WHERE kind='sales') AS capture_enabled,
        (SELECT settings->'escalation'->>'mode' FROM public.alk_workspaces WHERE kind='sales') AS escalation_mode,
        (SELECT count(*) FROM public.alk_customer_outbox) AS outbox,
        (SELECT count(*) FROM pg_proc WHERE proname='alk_ops_tick') AS tick_fn,
        (SELECT jsonb_object_agg(what, responsible) FROM public.alk_service_rules) AS rule_duties,
        (SELECT count(*) FROM public.alk_role_schedules WHERE duties = '{}') AS blocks_without_duties,
        (SELECT to_jsonb(s) - 'recipient_id' FROM public.alk_maqsam_incoming_settings s) AS incoming_alerts,
        (SELECT count(*) FROM pg_trigger WHERE tgname = 'alk_sales_agent_sync') AS legacy_sync_triggers,
        (SELECT count(*) FROM public.alk_sales_agents) AS sales_agents_rows,
        (SELECT count(*) FROM public.alk_sales_project_mappings) AS project_signals,
        (SELECT jsonb_object_agg(m.name, mo.name) FROM public.models m, jsonb_array_elements(m.schema->'sections') sec, jsonb_array_elements(sec->'fields') f, public.models mo
          WHERE m.name IN ('appointments','visits','financing','ownership_transfer') AND f->>'name' = 'project_id' AND mo.id::text = f->>'lookup_model_id') AS project_lookups,
        (SELECT jsonb_build_object('taps', count(*) FILTER (WHERE alkhoyool_private.mc_is_button_tap(i)),
            'bot_question_answers', count(*) FILTER (WHERE NOT alkhoyool_private.mc_is_button_tap(i) AND alkhoyool_private.mc_answers_bot_question(i)),
            'typed', count(*) FILTER (WHERE NOT alkhoyool_private.mc_is_button_tap(i) AND NOT alkhoyool_private.mc_answers_bot_question(i)))
          FROM public.alkhoyool_manychat_items i WHERE i.direction = 'in' AND i.item_kind = 'message' AND i.occurred_at > now() - interval '7 days') AS inbound_7d`);
      console.log('dry-run state', JSON.stringify(checks[0]));
    } finally {
      await client.query('ROLLBACK');
    }
    console.log(`rolled back after ${Date.now() - started} ms`);
  } else if (mode === '--apply') {
    for (const m of migrations) {
      if (appliedOf(m)) { console.log(`skip ${m.version} (already applied)`); continue; }
      const t = Date.now();
      await client.query('BEGIN');
      try {
        await client.query(guard);
        await client.query(m.body);
        await client.query('SET CONSTRAINTS ALL IMMEDIATE');
        await client.query(`INSERT INTO supabase_migrations.schema_migrations(version, name, statements) VALUES ($1, $2, ARRAY[$3])`, [m.version, m.name, m.sql]);
        await client.query('COMMIT');
        console.log(`applied ${m.version} ${m.name} (${Date.now() - t} ms) md5 ${createHash('md5').update(m.sql).digest('hex')}`);
      } catch (e) {
        await client.query('ROLLBACK').catch(() => {});
        throw new Error(`${m.version} failed and was rolled back: ${e.message}`);
      }
    }
    await client.query(`NOTIFY pgrst, 'reload schema'`);
  } else {
    for (const m of migrations) {
      const row = appliedOf(m);
      assert.ok(row, `${m.version} not applied`);
      assert.equal(row.digest, createHash('md5').update(m.sql).digest('hex'), `${m.version} statement digest differs`);
    }
    const state = await q(`SELECT
      (SELECT count(*) FROM public.alk_shifts) AS shifts,
      (SELECT settings->'capture'->>'enabled' FROM public.alk_workspaces WHERE kind='sales') AS capture_enabled,
      (SELECT settings->'escalation'->>'mode' FROM public.alk_workspaces WHERE kind='sales') AS escalation_mode,
      (SELECT count(*) FROM public.alk_customer_outbox) AS outbox,
      (SELECT has_function_privilege('anon','public.alk_coverage_save(uuid,text,jsonb)','EXECUTE')) AS anon_can_save,
      (SELECT has_function_privilege('anon','public.alk_sales_routing_save(uuid,text,jsonb)','EXECUTE')) AS anon_can_route,
      (SELECT count(*) FROM pg_trigger WHERE tgname = 'alk_sales_agent_sync') AS legacy_sync_triggers,
      (SELECT count(*) FROM pg_trigger WHERE tgname IN ('ac_alk_call_duty_credit','ac_alk_call_log_duty_credit')) AS duty_credit_triggers,
      (SELECT count(*) FROM pg_policies WHERE policyname = 'alk_sales_manager_call_recordings_read') AS manager_recording_policies,
      (SELECT count(*) FROM pg_indexes WHERE indexname = 'alk_records_model_phone_canon') AS phone_index,
      (SELECT count(*) FROM pg_trigger WHERE tgname = 'zz_alk_manychat_signals') AS inline_signal_triggers,
      (SELECT count(*) FROM cron.job WHERE jobname = 'alk-capture-drain' AND active) AS drain_jobs,
      (SELECT count(*) FROM public.alk_capture_queue) AS queued,
      (SELECT count(*) FROM information_schema.columns WHERE table_name = 'alk_capture_queue' AND column_name = 'call_log_id') AS call_queue,
      (SELECT count(*) FROM public.alk_contacts WHERE detail->>'kind' = 'flow_from_live_chat') AS flow_replies,
      (SELECT count(*) FROM public.records r JOIN public.models m ON m.id = r.model_id WHERE m.name = 'followups' AND r.data->>'completed_by_appointment' = 'true') AS tasks_completed_by_booking,
      (SELECT has_function_privilege('authenticated','public.record_assign_auto_id(uuid,uuid,text,integer)','EXECUTE')) AS members_can_number,
      (SELECT has_function_privilege('anon','public.record_assign_auto_id(uuid,uuid,text,integer)','EXECUTE')) AS anon_can_number,
      (SELECT count(*) FROM public.alk_sales_requests s JOIN public.records r ON r.id = s.task_id WHERE s.first_reply_at IS NOT NULL
          AND alkhoyool_private.sales_request_closes(s) AND r.data->>'followup_status' IN ('open','in_progress','scheduled')) AS answered_request_tasks_open,
      (SELECT count(*) FROM public.alk_response_obligations WHERE status IN ('responded','late_responded')
          AND responded_at < coalesce(clock_started_at, first_arrival_at)) AS replies_before_clock,
      (SELECT count(*) FROM public.records r JOIN public.models m ON m.id = r.model_id WHERE m.name = 'followups' AND r.data->'followup_type' ? 'whatsapp_follow_up'
          AND r.data->>'followup_status' IN ('open','in_progress','scheduled') AND r.data->>'sales_event_key' ~ '^manychat(_catch_up)?:') AS open_manychat_wa_followups,
      (SELECT count(*) FROM public.call_logs WHERE provider = 'maqsam' AND direction = 'inbound' AND status = 'completed' AND agent_user_id IS NOT NULL) AS credited_call_logs,
      (SELECT jsonb_object_agg(m.name, mo.name) FROM public.models m, jsonb_array_elements(m.schema->'sections') sec, jsonb_array_elements(sec->'fields') f, public.models mo
          WHERE m.name IN ('appointments','visits','financing','ownership_transfer') AND f->>'name' = 'project_id' AND mo.id::text = f->>'lookup_model_id') AS project_lookups,
      (SELECT count(*) FROM pg_proc WHERE proname IN ('mc_is_button_tap','contact_manychat_item','mc_after_our_answer','mc_answers_bot_question')) AS tap_functions,
      (SELECT has_function_privilege('authenticated','public.alk_ops_tick(timestamptz)','EXECUTE')) AS authenticated_can_tick,
      (SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind='r' AND c.relname LIKE 'alk\\_%' AND NOT c.relrowsecurity) AS alk_tables_without_rls`);
    console.log('verified', JSON.stringify(state[0]));
    const s = state[0];
    // Capture went live on 2026-10-11 (ManyChat signals go-live); the state is reported, not asserted.
    assert.equal(s.anon_can_save, false); assert.equal(s.authenticated_can_tick, false);
    assert.equal(s.anon_can_route, false); assert.equal(Number(s.legacy_sync_triggers), 0);
    assert.equal(Number(s.tap_functions), 4);
    assert.equal(Number(s.duty_credit_triggers), 2);
    assert.equal(Number(s.manager_recording_policies), 2);
    assert.equal(Number(s.phone_index), 1); assert.equal(Number(s.inline_signal_triggers), 0); assert.equal(Number(s.drain_jobs), 1); assert.equal(Number(s.call_queue), 1);
    assert.deepEqual(s.project_lookups, { appointments: 'all_projects', visits: 'all_projects', financing: 'all_projects', ownership_transfer: 'all_projects' });
    assert.equal(Number(s.alk_tables_without_rls), 0);
  }
} finally {
  await client.end();
}

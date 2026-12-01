/**
 * The scheduler's run history clean-up (20261103200200_cron_history_trim.sql) in a throwaway
 * database, with a stand-in for pg_cron's run table: only finished runs older than the window go,
 * each job keeps its newest runs whatever their age, runs under way or without a time stay, and
 * nobody signed in can call it. Scheduling the job needs the real pg_cron, so it is tried on the
 * test company in a transaction that rolls back (docs/fleet/releases.md).
 */
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

// Booting and filling a throwaway database takes far longer than the default five seconds on a busy machine.
vi.setConfig({ testTimeout: 120_000, hookTimeout: 120_000 });

const MIGRATION = readFileSync('supabase/migrations/20261103200200_cron_history_trim.sql', 'utf8');
let db: PGlite;
const scalar = async <T = unknown>(sql: string): Promise<T> => Object.values((await db.query<Record<string, T>>(sql)).rows[0] ?? { v: null })[0] as T;
const trim = (args = '') => scalar<number | null>(`select app_private.cron_history_trim(${args})`);
const left = async () => Object.fromEntries((await db.query<{ jobid: number; n: number }>(
  'select jobid, count(*)::int as n from cron.job_run_details group by jobid order by jobid')).rows.map((r) => [r.jobid, r.n]));

/** Runs in the order pg_cron numbers them, oldest first, so the run id grows with time. */
async function seed() {
  await db.exec(`TRUNCATE cron.job_run_details RESTART IDENTITY;
    -- Job 3, long ago: runs still under way, and failures recorded without a time after a restart.
    INSERT INTO cron.job_run_details(jobid, status, start_time, end_time) VALUES
      (3, 'running', now() - interval '25 days', NULL), (3, 'connecting', now() - interval '25 days', NULL),
      (3, 'sending', now() - interval '25 days', NULL), (3, 'starting', NULL, NULL), (3, 'failed', NULL, NULL);
    -- Job 2 runs rarely: three runs, 100, 70 and 40 days ago.
    INSERT INTO cron.job_run_details(jobid, status, start_time, end_time)
      SELECT 2, 'succeeded', now() - d * interval '1 day', now() - d * interval '1 day' + interval '3 seconds' FROM unnest(ARRAY[100, 70, 40]) WITH ORDINALITY AS u(d, ord) ORDER BY ord;
    -- Job 3 then ran 15 times in a burst 20 days ago.
    INSERT INTO cron.job_run_details(jobid, status, start_time, end_time)
      SELECT 3, 'succeeded', now() - interval '20 days' - g * interval '1 minute', now() - interval '20 days' - g * interval '1 minute' + interval '1 second'
        FROM generate_series(15, 1, -1) g ORDER BY g DESC;
    -- Job 1 runs every five minutes: 3,000 runs over about ten days, every fiftieth failed. Run g
    -- ended g*5 minutes and 28 seconds ago, so no run sits within a few seconds of a day boundary.
    INSERT INTO cron.job_run_details(jobid, status, start_time, end_time)
      SELECT 1, CASE WHEN g % 50 = 0 THEN 'failed' ELSE 'succeeded' END, now() - g * interval '5 minutes' - interval '30 seconds',
             now() - g * interval '5 minutes' - interval '28 seconds'
        FROM generate_series(3000, 1, -1) g ORDER BY g DESC;`);
}

beforeAll(async () => {
  db = new PGlite();
  await db.exec(`CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN;
    CREATE SCHEMA app_private;
    -- So that a refusal below comes from the function's own grant, not from the schema.
    GRANT USAGE ON SCHEMA app_private TO anon, authenticated;
    CREATE SCHEMA cron;
    CREATE TABLE cron.job_run_details(jobid bigint, runid bigserial PRIMARY KEY, job_pid integer, database text, username text,
      command text, status text, return_message text, start_time timestamptz, end_time timestamptz);`);
  await db.exec(MIGRATION);
});
afterAll(async () => { await db?.close(); });

describe('trimming the scheduler run history', () => {
  it('deletes only finished runs older than seven days, keeping every job its newest ten', async () => {
    await seed();
    const recentBefore = await scalar<number>(`select count(*)::int from cron.job_run_details where coalesce(end_time, start_time) >= now() - interval '7 days'`);
    // Job 1 loses its 985 runs older than seven days; job 2 keeps all three of its old runs; job 3
    // keeps its newest ten burst runs and the five under way or without a time, and loses five.
    expect(await trim()).toBe(990);
    expect(await left()).toEqual({ 1: 2015, 2: 3, 3: 15 });
    expect(await scalar<number>(`select count(*)::int from cron.job_run_details where coalesce(end_time, start_time) >= now() - interval '7 days'`)).toBe(recentBefore);
    expect(await scalar<number>(`select count(*)::int from cron.job_run_details where jobid = 3 and status not in ('succeeded', 'failed')`)).toBe(4);
    expect(await scalar<number>(`select count(*)::int from cron.job_run_details where jobid = 3 and status = 'failed' and end_time is null and start_time is null`)).toBe(1);
  });

  it('finds nothing more on the next run', async () => {
    expect(await trim()).toBe(0);
    expect(await left()).toEqual({ 1: 2015, 2: 3, 3: 15 });
  });

  it('follows a shorter window and fewer kept runs when asked', async () => {
    // Older than a day: job 1's runs 288 to 2015; job 2's oldest; job 3's burst runs beyond the newest two.
    expect(await trim(`interval '1 day', 2`)).toBe(1728 + 1 + 8);
    expect(await left()).toEqual({ 1: 287, 2: 2, 3: 7 });
    expect(await scalar<number>(`select min(runid)::int from cron.job_run_details where jobid = 2`)).toBe(7);
  });

  it('refuses to keep less than a day or less than one run per job', async () => {
    await expect(trim(`interval '12 hours'`)).rejects.toThrow(/Keep at least one day of history and one run per job/);
    await expect(trim(`interval '7 days', 0`)).rejects.toThrow(/Keep at least one day/);
    await expect(trim('NULL')).rejects.toThrow(/Keep at least one day/);
    await expect(trim(`interval '7 days', NULL`)).rejects.toThrow(/Keep at least one day/);
  });

  it('answers unknown, and changes nothing, where the database has no scheduler', async () => {
    await db.exec('ALTER TABLE cron.job_run_details RENAME TO job_run_details_away');
    try { expect(await trim()).toBeNull(); } finally { await db.exec('ALTER TABLE cron.job_run_details_away RENAME TO job_run_details'); }
  });

  it('cannot be called by anyone signed in or not', async () => {
    for (const role of ['anon', 'authenticated']) {
      await db.exec(`SET ROLE ${role}`);
      try { await expect(trim()).rejects.toThrow(/permission denied for function cron_history_trim/); } finally { await db.exec('RESET ROLE'); }
    }
  });

  it('replays on a database that already has it, and schedules nothing without pg_cron', async () => {
    await db.exec(MIGRATION);
    expect(await scalar<string>(`select to_regprocedure('app_private.cron_history_trim(interval,integer)')::text`)).toBe('app_private.cron_history_trim(interval,integer)');
    expect(await scalar<boolean>(`select exists (select 1 from pg_extension where extname = 'pg_cron')`)).toBe(false);
  });
});

// 20261201100100_cron_history_two_days.sql: the same hourly job keeps two days (Dammam move plan, finding #16).
const TWO_DAYS = readFileSync('supabase/migrations/20261201100100_cron_history_two_days.sql', 'utf8');
const TWO_DAYS_COMMAND = `select app_private.cron_history_trim(interval '2 days')`;

describe('keeping two days of scheduler history', () => {
  it('reschedules the same job, at the same minute, with the window written in its command', () => {
    expect(TWO_DAYS).toContain(`cron.schedule('app-cron-history-trim', '41 * * * *', $cmd$${TWO_DAYS_COMMAND}$cmd$)`);
    // The release refuses to finish unless pg_cron holds exactly that one job with that command.
    expect(TWO_DAYS).toContain(`command = $cmd$${TWO_DAYS_COMMAND}$cmd$ AND active`);
    expect(TWO_DAYS).toContain(`(SELECT count(*) FROM cron.job WHERE jobname = 'app-cron-history-trim') <> 1`);
    // Updated in place by name, never removed and added again, so the job keeps its id and its history.
    expect(TWO_DAYS).not.toMatch(/cron\.unschedule/);
  });

  it('applies cleanly, twice, and schedules nothing without pg_cron', async () => {
    await db.exec(TWO_DAYS);
    await db.exec(TWO_DAYS);
    expect(await scalar<boolean>(`select exists (select 1 from pg_extension where extname = 'pg_cron')`)).toBe(false);
  });

  it('deletes finished runs older than two days, keeping every job its newest ten', async () => {
    await seed();
    const recentBefore = await scalar<number>(`select count(*)::int from cron.job_run_details where coalesce(end_time, start_time) >= now() - interval '2 days'`);
    // Job 1's runs 576 to 3000 ended more than two days ago (run 576 ended 2 days and 28 seconds ago);
    // job 2 keeps its three old runs; job 3 keeps its newest ten burst runs and the five under way or
    // without a time, and loses five.
    expect(await trim(`interval '2 days'`)).toBe(2425 + 5);
    expect(await left()).toEqual({ 1: 575, 2: 3, 3: 15 });
    expect(await scalar<number>(`select count(*)::int from cron.job_run_details where coalesce(end_time, start_time) >= now() - interval '2 days'`)).toBe(recentBefore);
    expect(await trim(`interval '2 days'`)).toBe(0);
  });
});

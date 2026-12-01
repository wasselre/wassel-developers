// Local PGlite checks for wd-control keeping two days of scheduler history (control migration 20261201100000,
// Dammam move plan finding #16), on top of 20261129130000's trim. PGlite has no pg_cron, so the schedule is
// read from the migration and the window is tried on a test-only stand-in for cron.job_run_details.
// Synthetic rows only; no environment files, remote databases or providers.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';

const TRIM = readFileSync(new URL('../supabase/migrations/20261129130000_control_cron_history_trim.sql', import.meta.url), 'utf8');
const TWO_DAYS = readFileSync(new URL('../supabase/migrations/20261201100000_control_cron_history_two_days.sql', import.meta.url), 'utf8');
const COMMAND = "select control_private.cron_history_trim(interval '2 days')";
const db = new PGlite();
const q = async (text, params = []) => (await db.query(text, params)).rows;

beforeAll(async () => {
  await db.exec(`
    CREATE ROLE anon NOLOGIN;
    CREATE ROLE authenticated NOLOGIN;
    CREATE ROLE service_role NOLOGIN;
    CREATE SCHEMA control_private;
  `);
  await db.exec(TRIM);
});

afterAll(async () => { await db.close(); });

describe('control-cron-history-trim keeps two days', () => {
  it('reschedules the same job, at the same minute, with the window written in its command', () => {
    expect(TWO_DAYS).toContain(`cron.schedule('control-cron-history-trim', '41 * * * *', $cmd$${COMMAND}$cmd$)`);
    expect(TWO_DAYS).toContain(`command = $cmd$${COMMAND}$cmd$ AND active`);
    expect(TWO_DAYS).toContain("(SELECT count(*) FROM cron.job WHERE jobname = 'control-cron-history-trim') <> 1");
    expect(TWO_DAYS).not.toMatch(/cron\.unschedule/);
  });

  it('applies cleanly, twice, and schedules nothing without pg_cron', async () => {
    await db.exec(TWO_DAYS);
    await db.exec(TWO_DAYS);
    expect((await q("SELECT exists (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') AS on"))[0].on).toBe(false);
  });

  it('with two days, deletes finished runs older than that beyond each job\'s newest 10, and nothing else', async () => {
    // TEST STAND-IN for pg_cron's history table: only the columns the trim reads.
    await db.exec(`
      CREATE SCHEMA cron;
      CREATE TABLE cron.job_run_details(runid bigserial PRIMARY KEY, jobid bigint, status text, start_time timestamptz, end_time timestamptz);
    `);
    // Job 1: a minute probe for three days (4,320 runs; run i ended i minutes and 10 seconds ago).
    // Job 2: 5 runs 4 days ago (under the 10 kept). Job 3: 12 runs 3 days ago, one still "running".
    await q(`INSERT INTO cron.job_run_details(jobid, status, start_time, end_time)
             SELECT 1, 'succeeded', now() - i * interval '1 minute' - interval '12 seconds', now() - i * interval '1 minute' - interval '10 seconds'
               FROM generate_series(4320, 1, -1) AS i`);
    await q(`INSERT INTO cron.job_run_details(jobid, status, start_time, end_time)
             SELECT 2, 'failed', now() - interval '4 days', now() - interval '4 days' FROM generate_series(1, 5)`);
    await q(`INSERT INTO cron.job_run_details(jobid, status, start_time, end_time)
             SELECT 3, CASE WHEN i = 1 THEN 'running' ELSE 'succeeded' END, now() - interval '3 days', CASE WHEN i = 1 THEN NULL ELSE now() - interval '3 days' END
               FROM generate_series(1, 12) AS i`);

    const [{ trimmed }] = await q("SELECT control_private.cron_history_trim(interval '2 days') AS trimmed");
    // Job 1 keeps the 2,879 runs that ended within two days and loses 1,441; job 2 keeps all 5;
    // job 3 keeps its newest 10 and the running one (its oldest), losing 1.
    expect(Number(trimmed)).toBe(1441 + 1);
    const left = Object.fromEntries((await q('SELECT jobid, count(*)::int AS n FROM cron.job_run_details GROUP BY jobid')).map(row => [row.jobid, row.n]));
    expect(left).toEqual({ 1: 2879, 2: 5, 3: 11 });
    expect((await q("SELECT count(*)::int AS n FROM cron.job_run_details WHERE status = 'running'"))[0].n).toBe(1);
    expect(Number((await q("SELECT control_private.cron_history_trim(interval '2 days') AS trimmed"))[0].trimmed)).toBe(0);
  });
});

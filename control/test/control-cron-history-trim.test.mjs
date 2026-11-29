// Local PGlite checks for wd-control's scheduler history trim (control migration 20261129130000), the same rule
// as the company chain's app_private.cron_history_trim. PGlite has no pg_cron, so a test-only stand-in for
// cron.job_run_details is created after the migration; the migration itself schedules nothing here.
// Synthetic rows only; no environment files, remote databases or providers.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';

const db = new PGlite();
const q = async (text, params = []) => (await db.query(text, params)).rows;

beforeAll(async () => {
  await db.exec(`
    CREATE ROLE anon NOLOGIN;
    CREATE ROLE authenticated NOLOGIN;
    CREATE ROLE service_role NOLOGIN;
    CREATE SCHEMA control_private;
  `);
  await db.exec(readFileSync(new URL('../supabase/migrations/20261129130000_control_cron_history_trim.sql', import.meta.url), 'utf8'));
});

afterAll(async () => { await db.close(); });

describe('control_private.cron_history_trim', () => {
  it('knows nothing and trims nothing without a scheduler, and only the service role may run it', async () => {
    expect((await q('SELECT control_private.cron_history_trim() AS trimmed'))[0].trimmed).toBeNull();
    const [{ acl }] = await q("SELECT proacl::text AS acl FROM pg_proc WHERE oid = 'control_private.cron_history_trim(interval,integer)'::regprocedure");
    expect(acl).toContain('service_role=X');
    expect(acl).not.toMatch(/(^|[{,])(anon|authenticated)=|(^|[{,])=X/);
  });

  it('deletes finished runs older than the window beyond each job\'s newest 10, and nothing else', async () => {
    // TEST STAND-IN for pg_cron's history table: only the columns the trim reads.
    await db.exec(`
      CREATE SCHEMA cron;
      CREATE TABLE cron.job_run_details(runid bigserial PRIMARY KEY, jobid bigint, status text, start_time timestamptz, end_time timestamptz);
    `);
    // Job 1: 20 old finished runs, then 3 recent ones. Job 2: 4 old runs (under the 10 kept).
    // Job 3: 15 old runs, one of them still "running".
    await q(`INSERT INTO cron.job_run_details(jobid, status, start_time, end_time)
             SELECT 1, 'succeeded', now() - interval '30 days' + i * interval '1 minute', now() - interval '30 days' + i * interval '1 minute'
               FROM generate_series(1, 20) AS i`);
    await q(`INSERT INTO cron.job_run_details(jobid, status, start_time, end_time)
             SELECT 1, 'failed', now() - i * interval '1 hour', now() - i * interval '1 hour' FROM generate_series(1, 3) AS i`);
    await q(`INSERT INTO cron.job_run_details(jobid, status, start_time, end_time)
             SELECT 2, 'succeeded', now() - interval '60 days', now() - interval '60 days' FROM generate_series(1, 4)`);
    await q(`INSERT INTO cron.job_run_details(jobid, status, start_time, end_time)
             SELECT 3, CASE WHEN i = 1 THEN 'running' ELSE 'succeeded' END, now() - interval '20 days', NULL FROM generate_series(1, 15) AS i`);

    const [{ trimmed }] = await q('SELECT control_private.cron_history_trim() AS trimmed');
    // Job 1 keeps its newest 10 (3 recent + 7 old) and loses 13; job 2 keeps all 4;
    // job 3 keeps its newest 10 and the running one, losing 4.
    expect(Number(trimmed)).toBe(17);
    const left = Object.fromEntries((await q('SELECT jobid, count(*)::int AS n FROM cron.job_run_details GROUP BY jobid')).map(row => [row.jobid, row.n]));
    expect(left).toEqual({ 1: 10, 2: 4, 3: 11 });
    expect((await q("SELECT count(*)::int AS n FROM cron.job_run_details WHERE status = 'running'"))[0].n).toBe(1);
    // A second run finds nothing more to delete.
    expect(Number((await q('SELECT control_private.cron_history_trim() AS trimmed'))[0].trimmed)).toBe(0);
  });

  it('refuses to keep less than a day or less than one run per job', async () => {
    await expect(q("SELECT control_private.cron_history_trim(interval '1 hour', 10)")).rejects.toThrow(/at least one day/);
    await expect(q("SELECT control_private.cron_history_trim(interval '7 days', 0)")).rejects.toThrow(/one run per job/);
  });
});

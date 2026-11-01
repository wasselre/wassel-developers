import { PGlite } from '@electric-sql/pglite';
import { readdirSync, readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

// The job each company's database runs every minute. Its address is that company's
// own (vault secret app_origin); until both secrets exist it does nothing, quietly.
const file = readdirSync('supabase/migrations').find((name) => name.endsWith('_client_summaries.sql'));
const job = readFileSync(`supabase/migrations/${file}`, 'utf8').match(/'\* \* \* \* \*', \$job\$([\s\S]*?)\$job\$/)[1];

describe('the client summaries schedule', () => {
  const db = new PGlite();
  const posts = async () => (await db.query('select url, headers from net.posts')).rows;
  const secret = (name, value) => db.query('insert into vault.decrypted_secrets values($1,$2)', [name, value]);

  beforeAll(async () => {
    await db.exec(`
      CREATE SCHEMA vault; CREATE SCHEMA net;
      CREATE TABLE vault.decrypted_secrets(name text, decrypted_secret text);
      CREATE TABLE net.posts(url text, headers jsonb);
      CREATE FUNCTION net.http_post(url text, headers jsonb, body jsonb, timeout_milliseconds int) RETURNS bigint
        LANGUAGE sql AS $$ INSERT INTO net.posts VALUES (url, headers) RETURNING 1::bigint $$;
      CREATE TABLE public.app_client_summary_queue(next_at timestamptz, claimed_at timestamptz);
      INSERT INTO public.app_client_summary_queue VALUES (now() - interval '1 minute', NULL);`);
  });
  afterAll(() => db.close());
  beforeEach(() => db.exec('TRUNCATE vault.decrypted_secrets, net.posts'));

  it('names no company', () => {
    expect(job).not.toMatch(/https?:\/\//);
  });

  it('skips quietly while this company\'s address is absent', async () => {
    await secret('client_summary_worker_secret', 'fixture-secret');
    await expect(db.exec(job)).resolves.toBeTruthy();
    expect(await posts()).toEqual([]);
  });

  it('skips quietly while the worker secret is absent', async () => {
    await secret('app_origin', 'https://app.invalid');
    await db.exec(job);
    expect(await posts()).toEqual([]);
  });

  it('posts to this company\'s own worker once both are set', async () => {
    await secret('app_origin', 'https://app.invalid');
    await secret('client_summary_worker_secret', 'fixture-secret');
    await db.exec(job);
    const [post, ...rest] = await posts();
    expect(rest).toEqual([]);
    expect(post.url).toBe('https://app.invalid/api/client-summary-worker');
    expect(post.headers.Authorization).toBe('Bearer fixture-secret');
  });

  it('tolerates a trailing slash in the stored address', async () => {
    await secret('app_origin', 'https://app.invalid/');
    await secret('client_summary_worker_secret', 'fixture-secret');
    await db.exec(job);
    expect((await posts())[0].url).toBe('https://app.invalid/api/client-summary-worker');
  });

  it('stays idle with no work due', async () => {
    await secret('app_origin', 'https://app.invalid');
    await secret('client_summary_worker_secret', 'fixture-secret');
    await db.exec(`UPDATE public.app_client_summary_queue SET next_at = now() + interval '1 hour'`);
    await db.exec(job);
    expect(await posts()).toEqual([]);
    await db.exec(`UPDATE public.app_client_summary_queue SET next_at = now() - interval '1 minute'`);
  });
});

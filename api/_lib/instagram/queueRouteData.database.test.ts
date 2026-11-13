import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PGlite } from '@electric-sql/pglite';

// 20261112301400 on a stand-in of app_instagram_service that carries the real lines the migration
// changes, copied from 20261006082135 (claim, finish), 20261102400500 (hold) and 20261104200000 (enqueue).
const STAND_IN = `
CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
CREATE SCHEMA app_private;
CREATE TABLE public.app_marketing_execution(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), status text, reason text, attempts int NOT NULL DEFAULT 0,
  external_id text, external_url text, published_at timestamptz, updated_at timestamptz);
CREATE TABLE public.mos_publications(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), status text, hold_reason text, hold_detail text, bundle_post_id text,
  bundle_status text, bundle_error text, published_at timestamptz, external_url text, external_id text, bundle_synced_at timestamptz, updated_at timestamptz);
CREATE TABLE public.app_instagram_jobs(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), execution_id uuid, content_id uuid, publication_id uuid, snapshot jsonb NOT NULL DEFAULT '{}',
  status text NOT NULL DEFAULT 'pending', lease_token uuid, lease_until timestamptz, create_attempted_at timestamptz, cancel_requested_at timestamptz,
  provider_id text, provider_status text, error text, next_check_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz);
CREATE FUNCTION app_private.mk_placement_snapshot(p jsonb) RETURNS jsonb LANGUAGE sql AS $$ SELECT p $$;
CREATE FUNCTION public.app_instagram_service(p_action text, p_payload jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,public,pg_temp AS $fn$
DECLARE e record; j public.app_instagram_jobs; next_status text; ext_url text; posted timestamptz;
BEGIN
  IF p_action='hold' THEN
    UPDATE public.mos_publications SET hold_reason='waiting_release',hold_detail='Waiting for someone who can publish to send it.',updated_at=now()
     WHERE id=(p_payload->>'publication_id')::uuid;
    RETURN '{}'::jsonb;
  ELSIF p_action='enqueue' THEN
    SELECT gen_random_uuid() AS id, gen_random_uuid() AS content_id, (p_payload->>'publication_id')::uuid AS publication_id, p_payload->'snapshot' AS snapshot INTO e;
    INSERT INTO public.app_instagram_jobs(execution_id,content_id,publication_id,snapshot)
    VALUES(e.id,e.content_id,e.publication_id,app_private.mk_placement_snapshot(e.snapshot)||jsonb_build_object('destination',jsonb_strip_nulls(jsonb_build_object('bundle_account_id',p_payload->>'bundle_account_id','external_id',p_payload->>'external_id','handle',p_payload->>'handle')))) RETURNING * INTO j;
    RETURN to_jsonb(j);
  ELSIF p_action IN ('claim','cancel_claim') THEN
    SELECT * INTO j FROM public.app_instagram_jobs
    WHERE (NULLIF(p_payload->>'id','') IS NULL OR id=(p_payload->>'id')::uuid)
      AND status NOT IN ('posted','cancelled') AND (lease_until IS NULL OR lease_until<now())
      AND (p_action='cancel_claim' OR (next_check_at<=now() AND (status<>'error' OR NULLIF(p_payload->>'id','') IS NOT NULL)))
    ORDER BY next_check_at,id FOR UPDATE SKIP LOCKED LIMIT 1;
    IF j.id IS NULL THEN RETURN 'null'::jsonb; END IF;
    UPDATE public.app_instagram_jobs SET status=CASE WHEN p_action='cancel_claim' OR j.cancel_requested_at IS NOT NULL THEN 'cancelling' ELSE 'publishing' END,
      cancel_requested_at=CASE WHEN p_action='cancel_claim' THEN COALESCE(cancel_requested_at,now()) ELSE cancel_requested_at END,
      lease_token=gen_random_uuid(),lease_until=now()+interval '10 minutes',updated_at=now() WHERE id=j.id RETURNING * INTO j;
    UPDATE public.app_marketing_execution SET status='processing',reason=NULL,attempts=attempts+1,updated_at=now() WHERE id=j.execution_id;
    RETURN to_jsonb(j);
  ELSIF p_action='finish' THEN
    SELECT * INTO j FROM public.app_instagram_jobs WHERE id=(p_payload->>'id')::uuid AND lease_token=(p_payload->>'lease_token')::uuid AND lease_until>now() FOR UPDATE;
    IF j.id IS NULL THEN RAISE EXCEPTION 'INSTAGRAM:STALE_LEASE'; END IF;
    next_status:=p_payload->>'status';
    UPDATE public.app_instagram_jobs SET status=next_status,provider_id=COALESCE(p_payload->>'provider_id',provider_id),provider_status=p_payload->>'provider_status',error=p_payload->>'error',lease_token=NULL,lease_until=NULL,next_check_at=now()+interval '5 minutes',updated_at=now() WHERE id=j.id;
    RETURN '{}'::jsonb;
  END IF;
  RAISE EXCEPTION 'INSTAGRAM:UNKNOWN_ACTION';
END $fn$;`;

const MIGRATION = readFileSync('supabase/migrations/20261112301400_publish_queue_route_data.sql', 'utf8');
let db: PGlite;
type Row = Record<string, unknown>;
const service = async <T = Row>(action: string, payload: Row = {}) =>
  (await db.query<{ v: T }>(`select public.app_instagram_service($1,$2) as v`, [action, JSON.stringify(payload)])).rows[0]!.v;
const q = async <T = Row>(sql: string, args: unknown[] = []) => (await db.query<T>(sql, args)).rows;
const snapshotOf = async (payload: Row) => (await service<{ snapshot: Row }>('enqueue', payload)).snapshot;

beforeAll(async () => {
  db = new PGlite();
  await db.exec(STAND_IN);
  await db.exec(MIGRATION);
});
afterAll(async () => { await db.close(); });

describe('enqueue', () => {
  it('keeps a bridge post exactly as before when no new key is sent', async () => {
    expect(await snapshotOf({ snapshot: { platform: 'instagram' }, bundle_account_id: 'acc-1', external_id: '17', handle: 'brand' }))
      .toEqual({ platform: 'instagram', destination: { bundle_account_id: 'acc-1', external_id: '17', handle: 'brand' } });
  });
  it('records the in-house connection and the checked post settings', async () => {
    const snapshot = await snapshotOf({ snapshot: { platform: 'tiktok' }, bundle_account_id: 'inhouse:7f8c', external_id: 'open-id', handle: 'Brand', connection_id: '7f8c', data: { privacy_level: 'SELF_ONLY' } });
    expect(snapshot.destination).toEqual({ bundle_account_id: 'inhouse:7f8c', external_id: 'open-id', handle: 'Brand', connection_id: '7f8c' });
    expect(snapshot.data).toEqual({ privacy_level: 'SELF_ONLY' });
  });
  it('ignores settings that are not an object or are too large', async () => {
    expect((await snapshotOf({ snapshot: {}, data: 'x' })).data).toBeUndefined();
    expect((await snapshotOf({ snapshot: {}, data: { big: 'y'.repeat(3000) } })).data).toBeUndefined();
  });
});

describe('hold keeps the checked settings for release', () => {
  it('stores them on the held publication, and clears them when none are sent', async () => {
    const [pub] = await q<{ id: string }>(`insert into public.mos_publications(status) values ('scheduled') returning id`);
    await service('hold', { publication_id: pub!.id, data: { privacy_level: 'FOLLOWER_OF_CREATOR' } });
    expect((await q(`select hold_reason, post_settings from public.mos_publications where id=$1`, [pub!.id]))[0])
      .toEqual({ hold_reason: 'waiting_release', post_settings: { privacy_level: 'FOLLOWER_OF_CREATOR' } });
    await service('hold', { publication_id: pub!.id });
    expect((await q(`select post_settings from public.mos_publications where id=$1`, [pub!.id]))[0]).toEqual({ post_settings: null });
  });
});

describe('the queue does not starve due posts', () => {
  beforeEach(async () => { await db.exec('delete from public.app_instagram_jobs; delete from public.app_marketing_execution;'); });

  it('a waiting post is next checked at its time; 50 waiting posts never come before one due post', async () => {
    const execution = (await q<{ id: string }>(`insert into public.app_marketing_execution(status) values ('queued') returning id`))[0]!.id;
    await db.exec(`insert into public.app_instagram_jobs(execution_id, next_check_at) select '${execution}', now() - interval '1 hour' from generate_series(1,50)`);
    const tomorrow = new Date(Date.now() + 86_400_000).toISOString();
    for (let i = 0; i < 50; i++) {
      const job = await service<{ id: string; lease_token: string }>('claim');
      await service('finish', { id: job.id, lease_token: job.lease_token, status: 'scheduled', provider_status: 'WAITING', next_check_at: tomorrow });
    }
    const due = (await q<{ id: string }>(`insert into public.app_instagram_jobs(execution_id, next_check_at) values ($1, now() - interval '1 second') returning id`, [execution]))[0]!.id;
    const first = await service<{ id: string } | null>('claim');
    expect(first?.id).toBe(due);
    const waiting = await q<{ n: number }>(`select count(*)::int as n from public.app_instagram_jobs where provider_status='WAITING' and next_check_at > now() + interval '23 hours'`);
    expect(waiting[0]!.n).toBe(50);
  });

  it('never sets a next check in the past, and keeps five minutes when none is given', async () => {
    const id = (await q<{ id: string }>(`insert into public.app_instagram_jobs(next_check_at) values (now() - interval '1 minute') returning id`))[0]!.id;
    let job = await service<{ id: string; lease_token: string }>('claim', { id });
    await service('finish', { id, lease_token: job.lease_token, status: 'scheduled', next_check_at: '2000-01-01T00:00:00Z' });
    expect((await q<{ ok: boolean }>(`select next_check_at >= now() - interval '1 second' and next_check_at <= now() + interval '1 second' as ok from public.app_instagram_jobs where id=$1`, [id]))[0]!.ok).toBe(true);
    job = await service<{ id: string; lease_token: string }>('claim', { id });
    await service('finish', { id, lease_token: job.lease_token, status: 'scheduled' });
    expect((await q<{ ok: boolean }>(`select next_check_at > now() + interval '4 minutes' as ok from public.app_instagram_jobs where id=$1`, [id]))[0]!.ok).toBe(true);
  });

  it('does not count a check of a waiting post as an attempt', async () => {
    const execution = (await q<{ id: string }>(`insert into public.app_marketing_execution(status) values ('queued') returning id`))[0]!.id;
    const waiting = (await q<{ id: string }>(`insert into public.app_instagram_jobs(execution_id, provider_status) values ($1, 'WAITING') returning id`, [execution]))[0]!.id;
    await service('claim', { id: waiting });
    expect((await q<{ attempts: number }>(`select attempts from public.app_marketing_execution where id=$1`, [execution]))[0]!.attempts).toBe(0);
    const sent = (await q<{ id: string }>(`insert into public.app_instagram_jobs(execution_id, provider_status) values ($1, 'PROCESSING') returning id`, [execution]))[0]!.id;
    await service('claim', { id: sent });
    expect((await q<{ attempts: number }>(`select attempts from public.app_marketing_execution where id=$1`, [execution]))[0]!.attempts).toBe(1);
  });
});

describe('a person resolves a post the platform cannot report on', () => {
  const user = '00000000-0000-4000-8000-000000000099';
  async function uncertain(providerId: string | null) {
    const execution = (await q<{ id: string }>(`insert into public.app_marketing_execution(status) values ('processing') returning id`))[0]!.id;
    const pub = (await q<{ id: string }>(`insert into public.mos_publications(status, hold_reason) values ('scheduled','uncertain') returning id`))[0]!.id;
    const job = (await q<{ id: string }>(`insert into public.app_instagram_jobs(execution_id, publication_id, status, provider_id) values ($1,$2,'uncertain',$3) returning id`, [execution, pub, providerId]))[0]!.id;
    return { execution, pub, job };
  }

  it('records it as published, with who and the link', async () => {
    const r = await uncertain(null);
    await service('resolve', { id: r.job, outcome: 'published', user_id: user, external_url: 'https://www.snapchat.com/p/abc' });
    expect((await q(`select status, provider_id, resolved_by, resolution from public.app_instagram_jobs where id=$1`, [r.job]))[0])
      .toEqual({ status: 'posted', provider_id: `manual:${r.job}`, resolved_by: user, resolution: 'published' });
    expect((await q(`select status, external_url from public.mos_publications where id=$1`, [r.pub]))[0]).toEqual({ status: 'published', external_url: 'https://www.snapchat.com/p/abc' });
  });

  it('records it as not published, so it can be scheduled again', async () => {
    const r = await uncertain('1234');
    await service('resolve', { id: r.job, outcome: 'not_published', user_id: user });
    expect((await q(`select status, resolution from public.app_instagram_jobs where id=$1`, [r.job]))[0]).toEqual({ status: 'cancelled', resolution: 'not_published' });
    expect((await q(`select status, hold_reason, bundle_error from public.mos_publications where id=$1`, [r.pub]))[0])
      .toEqual({ status: 'scheduled', hold_reason: 'error', bundle_error: 'It was not posted. Schedule it again.' });
    expect((await q(`select status from public.app_marketing_execution where id=$1`, [r.execution]))[0]).toEqual({ status: 'failed' });
  });

  it('refuses without a person, and for a post that is not uncertain', async () => {
    const r = await uncertain(null);
    await expect(service('resolve', { id: r.job, outcome: 'published' })).rejects.toThrow(/RESOLVER_REQUIRED/);
    await service('resolve', { id: r.job, outcome: 'published', user_id: user });
    await expect(service('resolve', { id: r.job, outcome: 'not_published', user_id: user })).rejects.toThrow(/NOT_UNCERTAIN/);
  });
});

describe('re-running', () => {
  it('is safe to run twice', async () => {
    await db.exec(MIGRATION);
    const definition = (await db.query<{ d: string }>(`select pg_get_functiondef('public.app_instagram_service(text,jsonb)'::regprocedure) as d`)).rows[0]!.d;
    expect(definition.split(`p_action='resolve'`).length).toBe(2);
  });
});

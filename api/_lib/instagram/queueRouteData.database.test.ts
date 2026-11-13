import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PGlite } from '@electric-sql/pglite';

// 20261112301400: the queue records the in-house connection and the scheduled post settings on the job.
// The function below is a stand-in that carries the real enqueue line exactly as 20261104200000 (G4)
// left it; the migration finds and patches that line in place.
const STAND_IN = `
CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
CREATE SCHEMA app_private;
CREATE TABLE public.app_instagram_jobs(id serial PRIMARY KEY, execution_id int, content_id text, publication_id text, snapshot jsonb NOT NULL);
CREATE FUNCTION app_private.mk_placement_snapshot(p jsonb) RETURNS jsonb LANGUAGE sql AS $$ SELECT p $$;
CREATE FUNCTION public.app_instagram_service(p_action text, p_payload jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,public,pg_temp AS $fn$
DECLARE e record; j public.app_instagram_jobs;
BEGIN
  IF p_action='enqueue' THEN
    SELECT 1 AS id, 'content' AS content_id, 'publication' AS publication_id, p_payload->'snapshot' AS snapshot INTO e;
    INSERT INTO public.app_instagram_jobs(execution_id,content_id,publication_id,snapshot)
    VALUES(e.id,e.content_id,e.publication_id,app_private.mk_placement_snapshot(e.snapshot)||jsonb_build_object('destination',jsonb_strip_nulls(jsonb_build_object('bundle_account_id',p_payload->>'bundle_account_id','external_id',p_payload->>'external_id','handle',p_payload->>'handle')))) RETURNING * INTO j;
    RETURN to_jsonb(j);
  END IF;
  RAISE EXCEPTION 'INSTAGRAM:UNKNOWN_ACTION';
END $fn$;`;

const MIGRATION = readFileSync('supabase/migrations/20261112301400_publish_queue_route_data.sql', 'utf8');
let db: PGlite;
const enqueue = async (payload: Record<string, unknown>) =>
  (await db.query<{ v: { snapshot: Record<string, unknown> } }>(`select public.app_instagram_service('enqueue',$1) as v`, [JSON.stringify(payload)])).rows[0]!.v.snapshot;

beforeAll(async () => {
  db = new PGlite();
  await db.exec(STAND_IN);
  await db.exec(MIGRATION);
});
afterAll(async () => { await db.close(); });

describe('publish queue route data migration', () => {
  it('keeps a bridge post exactly as before when neither new key is sent', async () => {
    const snapshot = await enqueue({ snapshot: { platform: 'instagram' }, bundle_account_id: 'acc-1', external_id: '17', handle: 'brand' });
    expect(snapshot).toEqual({ platform: 'instagram', destination: { bundle_account_id: 'acc-1', external_id: '17', handle: 'brand' } });
  });

  it('records the in-house connection and the checked post settings', async () => {
    const snapshot = await enqueue({
      snapshot: { platform: 'tiktok' }, bundle_account_id: 'inhouse:7f8c', external_id: 'open-id', handle: 'Brand',
      connection_id: '7f8c', data: { privacy_level: 'SELF_ONLY', allow_comment: false },
    });
    expect(snapshot.destination).toEqual({ bundle_account_id: 'inhouse:7f8c', external_id: 'open-id', handle: 'Brand', connection_id: '7f8c' });
    expect(snapshot.data).toEqual({ privacy_level: 'SELF_ONLY', allow_comment: false });
  });

  it('ignores settings that are not an object or are too large', async () => {
    expect((await enqueue({ snapshot: {}, data: 'x' })).data).toBeUndefined();
    expect((await enqueue({ snapshot: {}, data: { big: 'y'.repeat(3000) } })).data).toBeUndefined();
  });

  it('is safe to run twice', async () => {
    await db.exec(MIGRATION);
    const definition = (await db.query<{ d: string }>(`select pg_get_functiondef('public.app_instagram_service(text,jsonb)'::regprocedure) as d`)).rows[0]!.d;
    expect(definition.split(`'connection_id',p_payload->>'connection_id'`).length).toBe(2);
  });
});

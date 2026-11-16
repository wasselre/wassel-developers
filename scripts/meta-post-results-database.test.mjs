// Meta organic post-result migration against the real table and function definitions.
// PGlite and synthetic rows only; no environment files, remote databases or providers.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { marketingDatabase } from './lib/marketing-pglite.mjs';

let db;
let q;
let scalar;
let U;
let uuid;
let access;
let role;
let reset;
let typeId;
const connection = '00000000-0000-4000-8000-000000005003';
const publication = '00000000-0000-4000-8000-000000005001';
const provider = '17841405822304914';
const record = (state, metrics = {}, error = {}, at = new Date().toISOString()) => scalar(
  'select public.app_meta_result_record($1,$2,$3,$4,$5,$6,$7)',
  [publication, provider, connection, state, at, JSON.stringify(metrics), JSON.stringify(error)],
);
const service = async (run) => {
  await db.exec('SET ROLE service_role');
  try { return await run(); } finally { await db.exec('RESET ROLE'); }
};
const section = (source, start, end) => {
  const from = source.indexOf(start);
  const to = source.indexOf(end, from);
  expect(from).toBeGreaterThanOrEqual(0);
  expect(to).toBeGreaterThan(from);
  return source.slice(from, to);
};

beforeAll(async () => {
  let read;
  ({ db, q, scalar, U, uuid, access, role, reset, typeId, read } = await marketingDatabase({ through: '_platform_first_formats.sql' }));
  const foundation = read('_foundation_02.sql');
  const publishing = read('_instagram_publishing.sql');
  const connections = read('_social_connections.sql');
  const channels = read('_social_channels.sql');
  await db.exec([
    section(publishing, 'CREATE TABLE public.app_instagram_jobs', 'CREATE UNIQUE INDEX app_instagram_one_active'),
    section(connections, 'CREATE TABLE public.app_social_connections', 'CREATE TABLE public.app_connect_nonces'),
    section(foundation, 'CREATE TABLE IF NOT EXISTS public."mos_metric_snapshots"', '\n);') + '\n);',
    section(channels, 'CREATE FUNCTION public.app_social_results', "NOTIFY pgrst, 'reload schema';"),
    read('_meta_post_results.sql'),
  ].join('\n'));
  await db.exec(`ALTER TABLE public.app_instagram_jobs ENABLE ROW LEVEL SECURITY;
    REVOKE ALL ON public.app_instagram_jobs FROM PUBLIC, anon, authenticated;
    GRANT ALL ON public.app_instagram_jobs TO service_role;
    ALTER TABLE public.mos_metric_snapshots ENABLE ROW LEVEL SECURITY;
    REVOKE ALL ON public.mos_metric_snapshots FROM PUBLIC, anon, authenticated;
    GRANT ALL ON public.mos_metric_snapshots TO service_role;`);
  const content = uuid(5000);
  const execution = uuid(5002);
  await q(`insert into mos_content(id,title,content_type_id,purpose,data)
    values($1,'Synthetic Meta post',$2,'organic','{}')`, [content, await typeId('post')]);
  await q(`insert into mos_publications(id,content_id,platform,placement,status,published_at)
    values($1,$2,'instagram','instagram_feed','published',now()-interval '1 day')`, [publication, content]);
  await q(`insert into app_marketing_execution(id,kind,subject_id,content_id,publication_id,destination,snapshot)
    values($1,'organic',$2,$2,$3,'instagram:synthetic','{}')`, [execution, content, publication]);
  await q(`insert into app_social_connections(id,platform,account_kind,external_id,display_name)
    values($1,'instagram','ig_account',$2,'Synthetic Instagram')`, [connection, provider]);
  await q(`insert into app_instagram_jobs(execution_id,content_id,publication_id,snapshot,status,provider_id,provider_status)
    values($1,$2,$3,$4,'posted',$5,'POSTED')`, [execution, content, publication, JSON.stringify({
      platform: 'instagram',
      destination: { connection_id: connection, external_id: provider, bundle_account_id: `inhouse:${connection}` },
    }), provider]);
  await db.exec(`SET ROLE authenticated; SELECT set_config('test.auth_uid','${U.owner}',false);`);
  await access('member_save', { user_id: U.manager, role_ids: [await role('manager')] });
  await reset();
}, 120_000);

beforeEach(async () => {
  await q('delete from mos_publication_metric_reads');
  await q('delete from mos_metric_snapshots');
  await q(`insert into mos_metric_snapshots(publication_id,captured_at,source,views)
    values($1,now()-interval '2 hours','api',20)`, [publication]);
});

afterAll(async () => { await db?.close(); });

describe('Meta post results migration', () => {
  it('adds the bilingual permission to exactly the roles that could view results', async () => {
    expect(await scalar(`select count(*)::int from app_permission_catalog
      where key='performance.refresh_platform' and workspace_kind='marketing' and not scoped and not external
        and label_en='Update post results from the platforms' and label_ar='تحديث نتائج المنشورات من المنصات'`)).toBe(1);
    expect(await scalar(`select count(*)::int from app_workspace_role_permissions rp
      join app_workspace_roles r on r.id=rp.role_id
      join app_workspaces w on w.id=r.workspace_id and w.kind='marketing'
      where rp.permission_key='performance.view' and not exists(
        select 1 from app_workspace_role_permissions added
        where added.role_id=rp.role_id and added.permission_key='performance.refresh_platform')`)).toBe(0);
  });

  it('returns only the bound in-house candidate and appends a complete Meta snapshot', async () => {
    const candidates = await service(() => q('select * from app_meta_result_candidates(50)'));
    expect(candidates).toHaveLength(1);
    expect(candidates[0]).toMatchObject({ publication_id: publication, provider_id: provider, connection_id: connection, external_id: provider });
    await service(() => record('ok', { views: 120, reach: 90, likes: 17, comments: 4, saves: 3, shares: 2, clicks: null, engagement: 26 }));
    expect((await q(`select source,views,reach,likes,comments,saves,shares,clicks,engagement from mos_metric_snapshots
      where publication_id=$1 order by captured_at desc limit 1`, [publication]))[0]).toEqual({
      source: 'meta', views: 120, reach: 90, likes: 17, comments: 4, saves: 3, shares: 2, clicks: null, engagement: 26,
    });
    expect((await q('select read_state,error_kind from mos_publication_metric_reads'))[0]).toEqual({ read_state: 'ok', error_kind: null });
  });

  it('preserves the older snapshots through errors and no-data reads', async () => {
    await service(() => record('ok', { views: 120, reach: 90 }));
    await service(() => record('error', {}, { kind: 'permission', code: '200', message: 'Synthetic permission failure' }));
    await service(() => record('no_data'));
    expect(await scalar('select count(*)::int from mos_metric_snapshots')).toBe(2);
    expect(await scalar('select views from mos_metric_snapshots order by captured_at desc limit 1')).toBe(120);
    expect((await q('select read_state,error_kind,error_code,error_message from mos_publication_metric_reads'))[0]).toEqual({
      read_state: 'no_data', error_kind: null, error_code: null, error_message: null,
    });
  });

  it('fails closed for malformed writes, stale bindings and browser callers', async () => {
    await expect(service(() => record('error'))).rejects.toThrow(/Invalid Meta read error/);
    await expect(service(() => scalar('select public.app_meta_result_record($1,$2,$3,$4,now(),NULL,$5)',
      [publication, provider, connection, 'ok', '{}']))).rejects.toThrow(/Invalid Meta result state/);
    await expect(service(() => scalar('select public.app_meta_result_record($1,$2,$3,$4,now(),$5,$6)',
      [publication, provider, uuid(5999), 'ok', '{"views":1}', '{}']))).rejects.toThrow(/binding is not valid/);
    await expect(service(() => q('select * from app_meta_result_candidates(51)'))).rejects.toThrow(/between 1 and 50/);
    await q("update mos_publications set published_at=now()+interval '1 day' where id=$1", [publication]);
    await expect(service(() => record('ok', { views: 1 }))).rejects.toThrow(/binding is not valid/);
    expect(await service(() => q('select * from app_meta_result_candidates(50)'))).toEqual([]);
    await q("update mos_publications set published_at=now()-interval '1 day' where id=$1", [publication]);
    await db.exec(`SET ROLE authenticated; SELECT set_config('test.auth_uid','${U.manager}',false);`);
    await expect(q('select * from app_meta_result_candidates(50)')).rejects.toThrow(/permission denied/);
    await expect(q('select * from mos_publication_metric_reads')).rejects.toThrow(/permission denied/);
    await reset();
  });

  it('keeps the original results signature and exposes the new fields only to results viewers', async () => {
    await service(() => record('error', {}, { kind: 'expired', code: '190', message: 'Synthetic expired token' }));
    await db.exec(`SET ROLE authenticated; SELECT set_config('test.auth_uid','${U.outsider}',false);`);
    await expect(scalar('select public.app_social_results(null,null)')).rejects.toThrow(/Permission required: results/);
    await db.exec(`RESET ROLE; SET ROLE authenticated; SELECT set_config('test.auth_uid','${U.manager}',false);`);
    const result = await scalar('select public.app_social_results(null,null)');
    expect(result.posts).toHaveLength(1);
    expect(result.posts[0]).toMatchObject({
      publication_id: publication, views: 20, reach: null, shares: null, clicks: null, source: 'api',
      read_state: 'error', read_error: { kind: 'expired', code: '190', message: 'Synthetic expired token' }, meta_in_house: true,
    });
    expect(result.posts[0].read_at).toBeTruthy();
    await reset();
  });
});

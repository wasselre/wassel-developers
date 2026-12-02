// HQ development space database rules on PGlite with the full control chain. Operators are synthetic.
import { PGlite } from '@electric-sql/pglite';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const MIGRATIONS = fileURLToPath(new URL('../supabase/migrations/', import.meta.url));
const OWNER = '00000000-0000-4000-8000-000000000301';
const PRODUCT = '00000000-0000-4000-8000-000000000302';
const SUPPORT = '00000000-0000-4000-8000-000000000303';
const OUTSIDER = '00000000-0000-4000-8000-000000000304';
const db = new PGlite();
const LEGACY_A = '00000000-0000-4000-8000-0000000004a1';
const LEGACY_B = '00000000-0000-4000-8000-0000000004a2';
const LEGACY_S1 = '00000000-0000-4000-8000-0000000004b1';
const LEGACY_S2 = '00000000-0000-4000-8000-0000000004b2';
const LEGACY_S3 = '00000000-0000-4000-8000-0000000004b3';
const LEGACY_S4 = '00000000-0000-4000-8000-0000000004b4';

async function as(user, aal, sql, params = []) {
  await db.query(`SELECT set_config('test.auth_uid', $1, false), set_config('test.jwt', $2, false)`,
    [user ?? '', user ? JSON.stringify({ sub: user, aal }) : '']);
  await db.exec(`SET ROLE ${user ? 'authenticated' : 'service_role'}`);
  try {
    return (await db.query(sql, params)).rows;
  } finally {
    await db.exec('RESET ROLE');
  }
}
const dev = async (user, op, args = {}, aal = 'aal2') => (await as(user, aal, 'SELECT public.hq_dev($1, $2::jsonb) AS r', [op, JSON.stringify(args)]))[0].r;
const connector = async (token, op, args = {}) => (await as(null, null, 'SELECT public.hq_dev_connector($1, $2, $3::jsonb) AS r', [token, op, JSON.stringify(args)]))[0].r;
const fails = (promise, pattern) => expect(promise).rejects.toThrow(pattern);
const store = (name) => db.query(`INSERT INTO storage.objects(bucket_id, name) VALUES ('hq-dev', $1)`, [name]);
const uuid = () => crypto.randomUUID();
/** As HQ uploads: reserve a path, then store the object there. */
const reserve = async (user, name) => (await dev(user, 'files.reserve', { name })).path;
const upload = async (user, name) => { const path = await reserve(user, name); await store(path); return path; };

beforeAll(async () => {
  await db.exec(`
    CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
    CREATE SCHEMA storage;
    CREATE TABLE storage.buckets(id text PRIMARY KEY,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
    CREATE TABLE storage.objects(id uuid DEFAULT gen_random_uuid(),bucket_id text,name text);
    ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
    GRANT USAGE ON SCHEMA storage TO authenticated,anon,service_role;
    GRANT SELECT, INSERT, DELETE ON storage.objects TO authenticated;
    GRANT ALL ON storage.objects TO service_role;
    CREATE SCHEMA auth;
    CREATE TABLE auth.users(id uuid PRIMARY KEY, banned_until timestamptz, last_sign_in_at timestamptz);
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS
      $$ SELECT nullif(current_setting('test.auth_uid', true), '')::uuid $$;
    CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS
      $$ SELECT coalesce(nullif(current_setting('test.jwt', true), ''), '{}')::jsonb $$;
    GRANT USAGE ON SCHEMA public, auth TO anon, authenticated, service_role;
  `);
  // The owner is an operator before the release, so the migration's seed reaches them.
  const files = readdirSync(MIGRATIONS).filter((name) => name.endsWith('.sql')).sort();
  for (const file of files) {
    if (file.startsWith('20261127120000')) {
      await db.exec(`
        INSERT INTO auth.users VALUES ('${OWNER}'), ('${PRODUCT}'), ('${SUPPORT}'), ('${OUTSIDER}');
        INSERT INTO public.fleet_operators(user_id, email) VALUES ('${OWNER}', 'owner@example.test'),
          ('${PRODUCT}', 'product@example.test'), ('${SUPPORT}', 'support@example.test');
        INSERT INTO public.fleet_operator_permissions(user_id, key) SELECT '${OWNER}', key FROM public.fleet_permission_catalog;
        INSERT INTO public.fleet_operator_permissions(user_id, key) VALUES ('${SUPPORT}', 'hq.clients.view');
      `);
    }
    if (file === '20261128120000_hq_dev_whiteboard.sql') {
      // Data from before the whiteboard: a process with a sub-process, placed and unplaced steps, in Marketing.
      await db.exec(`
        INSERT INTO public.hq_dev_processes(id, workspace, title, sort, created_by) VALUES
          ('${LEGACY_A}', 'marketing', 'Legacy campaign', 0, 'test'), ('${LEGACY_B}', 'marketing', 'Legacy brief', 1, 'test');
        UPDATE public.hq_dev_processes SET parent_id = '${LEGACY_A}' WHERE id = '${LEGACY_B}';
        INSERT INTO public.hq_dev_steps(id, process_id, title, sort, position_x, position_y, created_by) VALUES
          ('${LEGACY_S1}', '${LEGACY_A}', 'Placed one', 0, 500, 300, 'test'), ('${LEGACY_S2}', '${LEGACY_A}', 'Placed two', 1, 800, 420, 'test'),
          ('${LEGACY_S3}', '${LEGACY_A}', 'Never placed', 2, NULL, NULL, 'test'), ('${LEGACY_S4}', '${LEGACY_B}', 'Only unplaced', 0, NULL, NULL, 'test');
      `);
    }
    await db.exec(readFileSync(`${MIGRATIONS}${file}`, 'utf8'));
  }
  // The product owner gets only the development space.
  await db.exec(`INSERT INTO public.fleet_operator_permissions(user_id, key) VALUES ('${PRODUCT}', 'hq.dev.use')`);
  // The chain leaves the second factor off (owner decision 2026-11-28); switched on here to keep checking the rule.
  await db.exec(`UPDATE public.control_settings SET value = 'on' WHERE key = 'hq_require_aal2'`);
}, 120_000);

afterAll(async () => { await db.close(); });

describe('development space access', () => {
  it('seeds the key to whoever answered support tickets, and no one else', async () => {
    const rows = (await db.query(`SELECT user_id FROM public.fleet_operator_permissions WHERE key = 'hq.dev.use' ORDER BY user_id`)).rows;
    expect(rows.map((r) => r.user_id)).toEqual([OWNER, PRODUCT]);
  });

  it('refuses anonymous callers, operators without the key and a missing second factor', async () => {
    await db.exec('SET ROLE anon');
    await fails(db.query(`SELECT public.hq_dev('workspaces.list', '{}')`), /permission denied/);
    await db.exec('RESET ROLE');
    await fails(dev(OUTSIDER, 'workspaces.list'), /permission_required/);
    await fails(dev(SUPPORT, 'workspaces.list'), /permission_required/);
    await fails(dev(PRODUCT, 'workspaces.list', {}, 'aal1'), /second_factor_required/);
    await fails(as(PRODUCT, 'aal2', `SELECT control_private.hq_dev_run('${PRODUCT}', 'app', 'workspaces.list', '{}')`), /permission denied/);
    // The product owner has no client, price or fleet powers.
    await fails(as(PRODUCT, 'aal2', 'SELECT public.hq_clients()'), /permission_required/);
    const list = await dev(PRODUCT, 'workspaces.list');
    expect(list[0].key).toBe('property');
  });

  it('keeps the catalogue sync for the connector', async () => {
    await fails(dev(OWNER, 'screens.sync', { items: [] }), /unknown_operation/);
  });
});

describe('processes, steps, sources, screens and tickets', () => {
  let processId; let childId; let stepA; let stepB; let personId; let interviewId; let ticketId;

  it('builds processes and steps; a parent given by an older caller becomes an arrow, never a hierarchy', async () => {
    const p = await dev(PRODUCT, 'process.save', { workspace: 'property', title: 'Rent collection' });
    processId = p.id;
    expect(p.status).toBeNull();
    const child = await dev(PRODUCT, 'process.save', { workspace: 'property', title: 'Late rent', parentId: processId });
    childId = child.id;
    expect(child.parentId).toBeNull();
    await fails(dev(PRODUCT, 'process.save', { workspace: 'property', title: 'Elsewhere', parentId: LEGACY_A }), /process_not_found/);
    await fails(dev(PRODUCT, 'process.save', { workspace: 'nowhere', title: 'X y' }), /workspace_not_found/);
    stepA = (await dev(PRODUCT, 'step.save', { processId, title: 'Send the invoice', roles: ['Accountant'], exceptions: ['Tenant pays in cash'] })).id;
    const b = await dev(PRODUCT, 'step.save', { processId, title: 'Record the payment', after: stepA });
    stepB = b.id;
    await fails(dev(PRODUCT, 'step.save', { processId, title: 'Bad', roles: ['', 'x'] }), /invalid_roles/);
    const got = await dev(PRODUCT, 'process.get', { id: processId });
    expect(got.stepList).toHaveLength(2);
    expect(got.edges).toEqual([expect.objectContaining({ from: stepA, to: stepB })]);
    expect(got.children).toEqual([]);
    const board = await dev(PRODUCT, 'board.get', { workspace: 'property' });
    expect(board.links).toEqual([expect.objectContaining({ from: processId, to: childId, dashed: true })]);
    expect(got.stepList[0].exceptions).toEqual(['Tenant pays in cash']);
  });

  it('offers as assignees only operators who can sign in', async () => {
    const before = (await dev(PRODUCT, 'operators.list')).map((o) => o.id);
    expect(before).toContain(PRODUCT);
    await db.query(`UPDATE auth.users SET banned_until = now() + interval '1 year' WHERE id = $1`, [PRODUCT]);
    expect((await dev(OWNER, 'operators.list')).map((o) => o.id)).not.toContain(PRODUCT);
    await db.query(`UPDATE auth.users SET banned_until = NULL WHERE id = $1`, [PRODUCT]);
  });

  it('refuses a stale save', async () => {
    const p = await dev(PRODUCT, 'process.get', { id: processId });
    await dev(PRODUCT, 'process.save', { id: processId, version: p.version, description: 'Monthly' });
    await fails(dev(PRODUCT, 'process.save', { id: processId, version: p.version, description: 'Old' }), /version_conflict/);
    // Not a class-40 (retryable) error: PostgREST would retry it until the gateway times out (REL-L1).
    const code = (await db.query(`SELECT control_private.hq_dev_version_ok('{"version":1}'::jsonb, 2)`).catch((e) => e)).code;
    expect(code).toBe('P0001');
  });

  it('records sources with consent, links them anywhere and confirms a process by a real operator', async () => {
    personId = (await dev(PRODUCT, 'source.save', { kind: 'person', title: 'Operator at an office', details: { role: 'Manager', person_kind: 'operator' } })).id;
    await fails(dev(PRODUCT, 'source.save', { kind: 'person', title: 'Bad details', details: { sites: [] } }), /invalid_details/);
    await fails(dev(PRODUCT, 'source.save', { kind: 'link', title: 'No address' }), /invalid_url/);
    const comp = await dev(PRODUCT, 'source.save', { kind: 'competitor', title: 'A competitor', details: { sites: [{ url: 'https://example.test', label: 'Site' }] },
      links: [{ kind: 'workspace', id: 'property' }, { kind: 'workspace', id: 'sales' }, { kind: 'step', id: stepA }] });
    expect(comp.links).toHaveLength(3);
    const interview = await dev(PRODUCT, 'source.save', { kind: 'interview', title: 'Interview with the manager', details: { person_source: personId, held_on: '2026-11-26' } });
    interviewId = interview.id;
    await fails(dev(PRODUCT, 'source.save', { id: interviewId, consent: { status: 'given' } }), /consent_needs_how/);
    await fails(dev(PRODUCT, 'process.save', { id: processId, confirmed: true }), /confirmation_needs_who/);
    const confirmed = await dev(PRODUCT, 'process.save', { id: processId, confirmed: true, confirmedSource: personId, status: 'not_usable' });
    expect(confirmed).toMatchObject({ confirmed: true, confirmedBy: 'product@example.test', status: 'not_usable' });
    const sales = await dev(PRODUCT, 'sources.list', { workspace: 'sales' });
    expect(sales.map((s) => s.id)).toEqual([comp.id]);
    const byStep = await dev(PRODUCT, 'sources.list', { workspace: 'property' });
    expect(byStep.map((s) => s.id)).toContain(comp.id);
  });

  it('keeps recordings only with consent, from the bucket, of the right type', async () => {
    const path = await upload(PRODUCT, 'meeting.m4a');
    await fails(dev(PRODUCT, 'files.register', { ownerKind: 'source', ownerId: interviewId, role: 'recording', path, name: 'meeting.m4a', mime: 'audio/mp4', size: 1000 }), /recording_needs_consent/);
    await dev(PRODUCT, 'source.save', { id: interviewId, consent: { status: 'given', how: 'verbal', on: '2026-11-26' } });
    await fails(dev(PRODUCT, 'files.register', { ownerKind: 'source', ownerId: interviewId, role: 'recording', path: await reserve(PRODUCT, 'x.m4a'), name: 'x', mime: 'audio/mp4', size: 1 }), /file_not_stored/);
    // Sound of a person is never kept as a plain attachment, so the agreement rule cannot be stepped around.
    const other = await upload(PRODUCT, 'voice.m4a');
    await fails(dev(PRODUCT, 'files.register', { ownerKind: 'source', ownerId: interviewId, role: 'attachment', path: other, name: 'voice.m4a', mime: 'audio/mp4', size: 1 }), /invalid_mime/);
    // Someone else's reserved upload, or the connector's folder, cannot be registered from HQ.
    await fails(dev(OWNER, 'files.register', { ownerKind: 'source', ownerId: interviewId, role: 'recording', path: other, name: 'x', mime: 'audio/mp4', size: 1 }), /invalid_path/);
    await fails(dev(PRODUCT, 'files.register', { ownerKind: 'source', ownerId: interviewId, role: 'recording', path, name: 'x', mime: 'application/pdf', size: 1 }), /invalid_mime/);
    const file = await dev(PRODUCT, 'files.register', { ownerKind: 'source', ownerId: interviewId, role: 'recording', path, name: 'meeting.m4a', mime: 'audio/mp4', size: 1000 });
    await fails(dev(PRODUCT, 'source.save', { id: interviewId, consent: { status: 'refused' } }), /consent_recording_kept/);
    const begun = await dev(PRODUCT, 'transcript.begin', { sourceId: interviewId, fileId: file.id });
    expect(begun.path).toBe(path);
    await fails(dev(PRODUCT, 'transcript.begin', { sourceId: interviewId, fileId: file.id }), /transcript_pending/);
    await db.query(`SELECT public.hq_dev_transcript_result($1, 'job-1', NULL, NULL)`, [interviewId]);
    await db.query(`SELECT public.hq_dev_transcript_result($1, 'job-1', 'Hello', NULL)`, [interviewId]);
    const s = await dev(PRODUCT, 'source.get', { id: interviewId });
    expect(s).toMatchObject({ transcriptStatus: 'done', transcript: 'Hello' });
  });

  it('lets the browser upload only to its own reserved slot, read stored files and remove only its own unused upload', async () => {
    const visible = async (user) => (await as(user, 'aal2', `SELECT name FROM storage.objects WHERE bucket_id = 'hq-dev' ORDER BY name`)).map((r) => r.name);
    const slot = await reserve(PRODUCT, 'شاشة (1).png');
    expect(slot).toMatch(/^up\/[0-9a-f-]{36}\/[A-Za-z0-9._-]+\.png$/);
    await as(PRODUCT, 'aal2', `INSERT INTO storage.objects(bucket_id, name) VALUES ('hq-dev', '${slot}')`);
    await fails(as(PRODUCT, 'aal2', `INSERT INTO storage.objects(bucket_id, name) VALUES ('hq-dev', 'up/${uuid()}/a.png')`), /row-level security/);
    await fails(as(PRODUCT, 'aal2', `INSERT INTO storage.objects(bucket_id, name) VALUES ('hq-dev', 'capture/${uuid()}/a.png')`), /row-level security/);
    await fails(as(OWNER, 'aal2', `INSERT INTO storage.objects(bucket_id, name) VALUES ('hq-dev', '${await reserve(PRODUCT, 'b.png')}')`), /row-level security/);
    await fails(as(SUPPORT, 'aal2', `INSERT INTO storage.objects(bucket_id, name) VALUES ('hq-dev', 'up/${uuid()}/a.png')`), /row-level security/);
    // Its own unregistered upload is visible to the uploader only (the upload reads its row back), and removable.
    expect(await visible(PRODUCT)).toContain(slot);
    expect(await visible(OWNER)).not.toContain(slot);
    expect(await visible(SUPPORT)).toHaveLength(0);
    // As Storage removes: DELETE … RETURNING, so the read rule applies too.
    expect(await as(PRODUCT, 'aal2', `DELETE FROM storage.objects WHERE bucket_id = 'hq-dev' AND name = '${slot}' RETURNING name`)).toHaveLength(1);
    // A registered file is not removable from the browser; the hq-dev function removes it after file.delete.
    const recording = (await visible(PRODUCT)).find((name) => name.endsWith('meeting.m4a'));
    expect(await as(PRODUCT, 'aal2', `DELETE FROM storage.objects WHERE bucket_id = 'hq-dev' AND name = '${recording}' RETURNING name`)).toHaveLength(0);
    expect(await as(PRODUCT, 'aal1', `SELECT name FROM storage.objects WHERE bucket_id = 'hq-dev'`)).toHaveLength(0);
  });

  it('keeps a confirmation named and edits working when the confirming source is deleted', async () => {
    const person = await dev(PRODUCT, 'source.save', { kind: 'person', title: 'Office manager A' });
    const interview = await dev(PRODUCT, 'source.save', { kind: 'interview', title: 'Talk with A', details: { person_source: person.id } });
    const p = await dev(PRODUCT, 'process.save', { workspace: 'property', title: 'Deposits', confirmed: true, confirmedSource: person.id });
    const gone = await dev(PRODUCT, 'source.delete', { id: person.id });
    expect(gone.deleted).toBe(person.id);
    const after = (await dev(PRODUCT, 'processes.list', { workspace: 'property' })).find((x) => x.id === p.id);
    expect(after).toMatchObject({ confirmed: true, confirmedSource: null, confirmedNote: 'Office manager A' });
    await dev(PRODUCT, 'process.save', { id: p.id, title: 'Deposits and refunds', x: 10, y: 20 });
    expect((await dev(PRODUCT, 'source.get', { id: interview.id })).details).toEqual({});
    await dev(PRODUCT, 'process.delete', { id: p.id });
    await dev(PRODUCT, 'source.delete', { id: interview.id });
  });

  it('discards an upload whose registration was refused, never one in use', async () => {
    const orphan = await upload(PRODUCT, 'orphan.pdf');
    expect((await dev(PRODUCT, 'files.discard', { path: orphan })).paths).toEqual([orphan]);
    const used = (await as(PRODUCT, 'aal2', `SELECT name FROM storage.objects WHERE bucket_id = 'hq-dev' AND name LIKE '%meeting.m4a'`))[0].name;
    await fails(dev(PRODUCT, 'files.discard', { path: used }), /invalid_path/);
    await fails(dev(PRODUCT, 'files.discard', { path: 'capture/x' }), /invalid_path/);
    // Someone else's pending upload cannot be discarded.
    const pending = await reserve(OWNER, 'pending.pdf');
    await fails(dev(PRODUCT, 'files.discard', { path: pending }), /invalid_path/);
    await fails(dev(PRODUCT, 'files.discard', { path: `api/${uuid()}/x.pdf` }), /invalid_path/);
  });

  it('syncs the screens catalogue, links steps to screens and lists unlinked screens', async () => {
    const token = (await as(OWNER, 'aal2', `SELECT public.hq_dev_token_create('Capture', 30) AS r`))[0].r.token;
    expect(token).toMatch(/^hqd_[0-9a-f]{64}$/);
    const synced = await connector(token, 'screens.sync', { items: [
      { key: 'property_management', kind: 'page', workspace: 'property', route: '/property-management', labelEn: 'Property', labelAr: 'الأملاك' },
      { key: 'pm_agreements', kind: 'tab', workspace: 'property', route: '/property-management/agreements', labelEn: 'Agreements', labelAr: 'العقود' },
      { key: 'old_page', kind: 'page', workspace: 'unknown_kind', labelEn: 'Old', labelAr: 'قديم' },
    ] });
    expect(synced.synced).toBe(3);
    await dev(PRODUCT, 'screen.view_save', { pageKey: 'pm_agreements', name: 'renew-dialog', labelEn: 'Renew', labelAr: 'تجديد', viewKind: 'dialog' });
    await dev(PRODUCT, 'step.screens', { stepId: stepA, add: ['pm_agreements', 'pm_agreements/renew-dialog'] });
    await fails(dev(PRODUCT, 'step.screens', { stepId: stepA, add: ['missing'] }), /screen_not_found/);
    const unlinked = await dev(PRODUCT, 'screens.list', { unlinkedOnly: true });
    expect(unlinked.map((s) => s.key).sort()).toEqual(['old_page', 'property_management']);
    expect(unlinked.find((s) => s.key === 'old_page').workspace).toBe('general');
    // A later catalogue without old_page retires it; its view follows its page.
    const again = await connector(token, 'screens.sync', { items: [
      { key: 'property_management', kind: 'page', workspace: 'property', labelEn: 'Property', labelAr: 'الأملاك' },
      { key: 'pm_agreements', kind: 'tab', workspace: 'property', labelEn: 'Agreements', labelAr: 'العقود' },
    ] });
    expect(again.retired).toBe(1);
    // A call without a list, or with a wrong-shaped one, is refused and retires nothing (REL-L2).
    for (const args of [{}, { items: null }, { items: 'x' }, { items: {} }]) {
      await fails(connector(token, 'screens.sync', args), /invalid_items/);
    }
    await fails(connector(token, 'files.register', { ownerKind: 'screen', ownerId: 'pm_agreements', role: 'picture', path: 'capture/x/y.png', name: 'y.png', mime: 'image/png' }), /invalid_size/);
    expect((await dev(PRODUCT, 'screens.list', { workspace: 'property' })).filter((s) => s.retired)).toHaveLength(0);
    const all = await dev(PRODUCT, 'screens.list', { workspace: 'property' });
    expect(all.find((s) => s.key === 'pm_agreements').route).toBe('/property-management/agreements');
    await fails(dev(PRODUCT, 'screen.route', { key: 'pm_agreements', route: 'people' }), /invalid_route/);
    // A picture: captured by the connector, uploaded by a person; the newer one replaces the older.
    const capPath = `capture/${uuid()}/pm_agreements.png`;
    await store(capPath);
    const cap = await connector(token, 'files.register', { ownerKind: 'screen', ownerId: 'pm_agreements', role: 'picture', path: capPath, name: 'pm_agreements.png', mime: 'image/png', size: 10 });
    const pic = await connector(token, 'screen.picture', { key: 'pm_agreements', fileId: cap.id, release: 'abc123' });
    expect(pic).toMatchObject({ pictureOrigin: 'capture', pictureRelease: 'abc123' });
    await fails(dev(PRODUCT, 'files.register', { ownerKind: 'screen', ownerId: 'pm_agreements', role: 'picture', path: capPath, name: 'x', mime: 'image/png', size: 1 }), /invalid_path/);
    const upPath = await upload(PRODUCT, 'dialog.png');
    const up = await dev(PRODUCT, 'files.register', { ownerKind: 'screen', ownerId: 'pm_agreements', role: 'picture', path: upPath, name: 'dialog.png', mime: 'image/png', size: 10 });
    const replaced = await dev(PRODUCT, 'screen.picture', { key: 'pm_agreements', fileId: up.id });
    expect(replaced.replaced).toEqual([capPath]);
    const got = await dev(PRODUCT, 'process.get', { id: processId });
    expect(got.stepList[0].screens.map((s) => s.key)).toEqual(['pm_agreements', 'pm_agreements/renew-dialog']);
    expect(got.stepList[0].screens[0].picture.path).toBe(upPath);
  });

  it('opens a ticket on any selection, orders, assigns and comments on it', async () => {
    const t = await dev(PRODUCT, 'ticket.save', { workspace: 'property', title: 'Cash payments', problem: 'No way to record cash.',
      checkText: 'Record a cash payment', targets: [{ kind: 'step', id: stepA }, { kind: 'step', id: stepB }] });
    ticketId = t.id;
    expect(t.targets).toHaveLength(2);
    const t2 = await dev(PRODUCT, 'ticket.save', { workspace: 'property', title: 'Two processes', problem: 'Both.',
      targets: [{ kind: 'process', id: processId }, { kind: 'process', id: childId }] });
    await fails(dev(PRODUCT, 'ticket.save', { workspace: 'sales', title: 'Wrong place', problem: 'x', targets: [{ kind: 'step', id: stepA }] }), /invalid_targets/);
    await fails(dev(PRODUCT, 'ticket.save', { id: ticketId, assignee: SUPPORT }), /invalid_assignee/);
    await dev(PRODUCT, 'ticket.save', { id: ticketId, assignee: OWNER, status: 'building' });
    const ordered = await dev(PRODUCT, 'tickets.reorder', { workspace: 'property', ids: [t2.id] });
    expect(ordered.map((x) => x.id)).toEqual([t2.id, ticketId]);
    const commented = await dev(PRODUCT, 'ticket.comment', { ticketId, body: 'Which receipt?' });
    expect(commented.commentList[0]).toMatchObject({ body: 'Which receipt?', authorEmail: 'product@example.test', via: 'app' });
    const mockPath = await upload(PRODUCT, 'mockup.html');
    const mock = await dev(PRODUCT, 'files.register', { ownerKind: 'ticket', ownerId: ticketId, role: 'mockup', path: mockPath, name: 'mockup.html', mime: 'text/html', size: 50 });
    const withMock = await dev(PRODUCT, 'ticket.save', { id: ticketId, mockupFile: mock.id });
    expect(withMock.mockup.id).toBe(mock.id);
    const process = await dev(PRODUCT, 'process.get', { id: processId });
    expect(process.ticketList.map((x) => x.id).sort()).toEqual([ticketId, t2.id].sort());
    const done = await dev(PRODUCT, 'ticket.save', { id: ticketId, status: 'done' });
    expect(done.closedAt).not.toBeNull();
    expect((await dev(PRODUCT, 'tickets.list', { workspace: 'property' })).map((x) => x.id)).toEqual([t2.id]);
    // An operator who leaves does not block on their assigned tickets.
    await db.query(`INSERT INTO auth.users VALUES ('00000000-0000-4000-8000-000000000309')`);
    await db.query(`INSERT INTO public.fleet_operators(user_id, email) VALUES ('00000000-0000-4000-8000-000000000309', 'leaver@example.test')`);
    await db.query(`INSERT INTO public.fleet_operator_permissions(user_id, key) VALUES ('00000000-0000-4000-8000-000000000309', 'hq.dev.use')`);
    await dev(PRODUCT, 'ticket.save', { id: t2.id, assignee: '00000000-0000-4000-8000-000000000309' });
    await db.query(`DELETE FROM public.fleet_operators WHERE user_id = '00000000-0000-4000-8000-000000000309'`);
    expect((await dev(PRODUCT, 'ticket.get', { id: t2.id })).assignee).toBeNull();
  });

  it('removes a step from tickets and sources when it is deleted', async () => {
    await dev(PRODUCT, 'step.delete', { id: stepB });
    const t = await dev(PRODUCT, 'ticket.get', { id: ticketId });
    expect(t.targets.map((x) => x.id)).toEqual([stepA]);
    await dev(PRODUCT, 'process.delete', { id: processId });
    expect((await dev(PRODUCT, 'ticket.get', { id: ticketId })).targets).toEqual([]);
    // The process it pointed to stays: an arrow, not a parent.
    expect((await dev(PRODUCT, 'processes.list', { workspace: 'property' })).map((p) => p.id)).toEqual([childId]);
    await dev(PRODUCT, 'process.delete', { id: childId });
    expect(await dev(PRODUCT, 'processes.list', { workspace: 'property' })).toEqual([]);
  });

  it('audits writes with who and how', async () => {
    const rows = (await db.query(`SELECT actor, detail FROM public.fleet_audit WHERE action = 'hq_dev_ticket_comment'`)).rows;
    expect(rows[0]).toMatchObject({ actor: PRODUCT, detail: expect.objectContaining({ via: 'app' }) });
    const sync = (await db.query(`SELECT actor, detail FROM public.fleet_audit WHERE action = 'hq_dev_screens_sync'`)).rows;
    expect(sync[0]).toMatchObject({ actor: OWNER, detail: expect.objectContaining({ via: 'connector' }) });
  });
});

describe('workflow rules from the first review', () => {
  it('keeps Works and Proven for mapped processes, and Proven for confirmed ones', async () => {
    const p = await dev(PRODUCT, 'process.save', { workspace: 'sales', title: 'Booking a unit' });
    await fails(dev(PRODUCT, 'process.save', { id: p.id, status: 'works' }), /status_needs_steps/);
    const a = await dev(PRODUCT, 'step.save', { processId: p.id, title: 'Hold the unit' });
    await dev(PRODUCT, 'process.save', { id: p.id, status: 'works' });
    await fails(dev(PRODUCT, 'process.save', { id: p.id, status: 'proven' }), /proven_needs_confirmation/);
    await dev(PRODUCT, 'process.save', { id: p.id, status: 'proven', confirmed: true, confirmedNote: 'Sales manager at office B, 26 Nov' });
    // A step added after the last one in a straight line is inserted, not forked.
    const c = await dev(PRODUCT, 'step.save', { processId: p.id, title: 'Sign the reservation', after: a.id });
    const b = await dev(PRODUCT, 'step.save', { processId: p.id, title: 'Take the deposit', after: a.id });
    const edges = (await dev(PRODUCT, 'process.get', { id: p.id })).edges.map((e) => `${e.from}>${e.to}`).sort();
    expect(edges).toEqual([`${a.id}>${b.id}`, `${b.id}>${c.id}`].sort());
    // Deleting every step takes Works/Proven back to not rated.
    for (const step of [a, b, c]) await dev(PRODUCT, 'step.delete', { id: step.id });
    expect((await dev(PRODUCT, 'process.get', { id: p.id })).status).toBeNull();
    await dev(PRODUCT, 'process.save', { id: p.id, title: 'Booking a unit (renamed)' });
    await dev(PRODUCT, 'step.save', { processId: p.id, title: 'Hold the unit again' });
    await dev(PRODUCT, 'process.save', { id: p.id, status: 'proven' });
  });

  it('records a decision on a screen, and opens a ticket on screens', async () => {
    const token = (await as(OWNER, 'aal2', `SELECT public.hq_dev_token_create('Catalogue', 30) AS r`))[0].r.token;
    await connector(token, 'screens.sync', { items: [
      { key: 'sw_deals', kind: 'tab', workspace: 'sales', labelEn: 'Deals', labelAr: 'الصفقات' },
      { key: 'sw_clients', kind: 'tab', workspace: 'sales', labelEn: 'Clients', labelAr: 'العملاء' },
    ] });
    await fails(dev(PRODUCT, 'screen.decide', { key: 'sw_deals', decision: 'keep' }), /keep_needs_reason/);
    await dev(PRODUCT, 'screen.decide', { key: 'sw_deals', decision: 'keep', note: 'Managers check deals weekly' });
    expect((await dev(PRODUCT, 'screens.list', { workspace: 'sales', unlinkedOnly: true })).map((x) => x.key)).toEqual(['sw_clients']);
    const t = await dev(PRODUCT, 'ticket.save', { workspace: 'sales', title: 'Remove the clients tab', problem: 'No step uses it.', targets: [{ kind: 'screen', id: 'sw_clients' }] });
    expect(t.screens.map((x) => x.key)).toEqual(['sw_clients']);
    expect(t.screenDetails[0]).toMatchObject({ key: 'sw_clients', openTickets: 1 });
    await fails(dev(PRODUCT, 'ticket.save', { workspace: 'sales', title: 'Bad screen', problem: 'x', targets: [{ kind: 'screen', id: 'nope' }] }), /invalid_targets/);
  });

  it('shows a builder their queue, the opener what waits for checking, and the week', async () => {
    const step = await dev(PRODUCT, 'step.save', { processId: (await dev(PRODUCT, 'processes.list', { workspace: 'sales' }))[0].id, title: 'Send the offer', roles: ['Agent'], rules: 'Within a day', exceptions: ['Client abroad'] });
    const t = await dev(PRODUCT, 'ticket.save', { workspace: 'sales', title: 'Offer by WhatsApp', problem: 'Offers go by email only.', targets: [{ kind: 'step', id: step.id }], assignee: OWNER });
    expect(t.stepDetails[0]).toMatchObject({ title: 'Send the offer', roles: ['Agent'], rules: 'Within a day', exceptions: ['Client abroad'] });
    expect((await dev(OWNER, 'tickets.list', { assignee: 'me' })).map((x) => x.id)).toContain(t.id);
    expect((await dev(PRODUCT, 'tickets.list', { assignee: 'me' })).map((x) => x.id)).not.toContain(t.id);
    await dev(OWNER, 'ticket.save', { id: t.id, status: 'checking' });
    expect((await dev(PRODUCT, 'tickets.list', { whose: 'to_check' })).map((x) => x.id)).toEqual([t.id]);
    await dev(PRODUCT, 'ticket.save', { id: t.id, status: 'done' });
    const week = await dev(PRODUCT, 'workspace.week', { workspace: 'sales' });
    expect(week.ticketsDone.map((x) => x.id)).toContain(t.id);
    expect(week.processChanges.some((x) => x.title === 'Booking a unit (renamed)' && x.status === 'proven')).toBe(true);
  });
});

describe('the workspace whiteboard', () => {
  it('lays out what existed before it: frames per process, steps inside, sub-processes as arrows', async () => {
    const board = await dev(PRODUCT, 'board.get', { workspace: 'marketing' });
    const a = board.processes.find((p) => p.id === LEGACY_A); const b = board.processes.find((p) => p.id === LEGACY_B);
    expect(a.x).toBeGreaterThan(b.x); // the first process on the right
    expect(a.y).toBe(b.y);
    const step = (id) => board.steps.find((s) => s.id === id);
    // Placed steps keep their shape, moved to start inside the frame and mirrored as the Arabic board showed them.
    expect([step(LEGACY_S1).x, step(LEGACY_S1).y]).toEqual([340, 80]);
    expect([step(LEGACY_S2).x, step(LEGACY_S2).y]).toEqual([40, 200]);
    // The unplaced one goes in a row below; every step fits inside its frame.
    expect(step(LEGACY_S3).y).toBeGreaterThan(200);
    for (const s of board.steps) {
      const f = board.processes.find((p) => p.id === s.processId);
      expect(s.x).toBeGreaterThanOrEqual(0); expect(s.y).toBeGreaterThanOrEqual(0);
      expect(s.x + 180).toBeLessThanOrEqual(f.w); expect(s.y + 70).toBeLessThanOrEqual(f.h);
    }
    expect(step(LEGACY_S4).kind).toBe('step');
    expect(board.links).toEqual([expect.objectContaining({ from: LEGACY_A, to: LEGACY_B, dashed: true })]);
    // The arrow replaces the hierarchy: no parent is left to take the other process with it on delete.
    expect((await db.query(`SELECT count(*)::int AS n FROM public.hq_dev_processes WHERE parent_id IS NOT NULL`)).rows[0].n).toBe(0);
  });

  let p1; let p2; let s1; let s2; let s3;
  it('adds processes and boxes of every kind, joined as they are added', async () => {
    p1 = (await dev(PRODUCT, 'board.process_add', { workspace: 'sales', title: 'Lead intake', x: 1000, y: 0, w: 900, h: 400 })).id;
    const second = await dev(PRODUCT, 'board.process_add', { workspace: 'sales', title: 'Viewing', x: 0, y: 0, after: p1 });
    p2 = second.id;
    expect([second.w, second.h]).toEqual([900, 400]);
    s1 = (await dev(PRODUCT, 'board.step_add', { processId: p1, kind: 'start', title: 'A lead arrives', x: 700, y: 80 })).id;
    const q = await dev(PRODUCT, 'board.step_add', { processId: p1, kind: 'decide', title: 'Serious?', x: 450, y: 80, after: s1 });
    s2 = q.id;
    expect(q.kind).toBe('decide');
    // A box in another process, joined from the decision with a word on the arrow.
    s3 = (await dev(PRODUCT, 'board.step_add', { processId: p2, title: 'Book a viewing', x: 600, y: 80, after: s2, label: 'Yes' })).id;
    await fails(dev(PRODUCT, 'board.step_add', { processId: p1, kind: 'circle', title: 'Nope' }), /invalid_kind/);
    await fails(dev(PRODUCT, 'board.step_add', { processId: p1, title: 'x' }), /invalid_title/);
    await fails(dev(PRODUCT, 'board.step_add', { processId: p1, title: 'Far away', after: LEGACY_S1 }), /invalid_after/);
    const board = await dev(PRODUCT, 'board.get', { workspace: 'sales' });
    expect(board.edges).toEqual(expect.arrayContaining([expect.objectContaining({ from: s1, to: s2, label: '' }),
      expect.objectContaining({ from: s2, to: s3, label: 'Yes', dashed: false })]));
    expect(board.links).toEqual([expect.objectContaining({ from: p1, to: p2 })]);
  });

  it('joins any two steps of a workspace, and any two of its processes, never across workspaces', async () => {
    const e = await dev(PRODUCT, 'board.edge_save', { from: s3, to: s1, label: 'No-show', dashed: true });
    expect(e).toEqual(expect.objectContaining({ from: s3, to: s1, label: 'No-show', dashed: true }));
    // Saving again with only dashed keeps the word.
    expect((await dev(PRODUCT, 'board.edge_save', { from: s3, to: s1, dashed: false })).label).toBe('No-show');
    await fails(dev(PRODUCT, 'board.edge_save', { from: s3, to: LEGACY_S1 }), /step_not_found/);
    await fails(dev(PRODUCT, 'board.edge_save', { from: s3, to: s3 }), /invalid_to/);
    await fails(dev(PRODUCT, 'board.edge_save', { from: s3, to: s1, dashed: 'yes' }), /invalid_dashed/);
    const l = await dev(PRODUCT, 'board.link_save', { from: p2, to: p1, label: 'Lost' });
    await fails(dev(PRODUCT, 'board.link_save', { from: p2, to: LEGACY_A }), /process_not_found/);
    await dev(PRODUCT, 'board.link_delete', { id: l.id });
    await fails(dev(PRODUCT, 'board.link_delete', { id: l.id }), /link_not_found/);
  });

  it('moves frames and boxes, and a box dropped in another process joins it with its arrows', async () => {
    await dev(PRODUCT, 'board.place', { items: [{ kind: 'process', id: p2, x: -50, y: 20, w: 1000, h: 500 }, { kind: 'step', id: s2, x: 300, y: 90, processId: p2 }] });
    const board = await dev(PRODUCT, 'board.get', { workspace: 'sales' });
    const f = board.processes.find((p) => p.id === p2);
    expect([f.x, f.y, f.w, f.h]).toEqual([-50, 20, 1000, 500]);
    expect(board.steps.find((s) => s.id === s2)).toEqual(expect.objectContaining({ processId: p2, x: 300, y: 90 }));
    // Its arrow out now belongs to its new process: deleting the old one keeps it.
    const edges = (await db.query(`SELECT process_id FROM public.hq_dev_edges WHERE from_step = '${s2}'`)).rows;
    expect(edges.every((r) => r.process_id === p2)).toBe(true);
    await fails(dev(PRODUCT, 'board.place', { items: [{ kind: 'step', id: s2, x: 1, y: 1, processId: LEGACY_A }] }), /invalid_processId/);
    await fails(dev(PRODUCT, 'board.place', {}), /invalid_items/);
    await fails(dev(PRODUCT, 'board.place', { items: [{ kind: 'step', id: s2 }] }), /invalid_items/);
    await fails(dev(PRODUCT, 'board.place', { items: [{ kind: 'frame', id: s2, x: 1, y: 1 }] }), /invalid_items/);
  });

  it('saves a box\'s words, and a note box is named by its note', async () => {
    const p = await dev(PRODUCT, 'board.text', { kind: 'process', id: p1, title: 'Lead intake and triage', rules: 'Answer within the hour.', note: 'From the sales interview.' });
    expect(p).toEqual(expect.objectContaining({ title: 'Lead intake and triage', rules: 'Answer within the hour.', note: 'From the sales interview.' }));
    const n = (await dev(PRODUCT, 'board.step_add', { processId: p1, kind: 'note', title: 'Note', note: 'first words' })).id;
    const saved = await dev(PRODUCT, 'board.text', { kind: 'step', id: n, note: 'Agents call back from their own phones.' });
    expect(saved.title).toBe('Agents call back from their own phones.');
    await fails(dev(PRODUCT, 'board.text', { kind: 'step', id: s1, title: '' }), /invalid_title/);
    await fails(dev(PRODUCT, 'board.text', { kind: 'thing', id: s1, title: 'Hi there' }), /invalid_kind/);
  });

  it('shows on each box its sources, screens and open tickets', async () => {
    const src = await dev(PRODUCT, 'source.save', { kind: 'report', title: 'Sales report' });
    await dev(PRODUCT, 'source.link', { sourceId: src.id, kind: 'step', id: s1 });
    const t = await dev(PRODUCT, 'ticket.save', { workspace: 'sales', title: 'Faster lead alerts', problem: 'Agents miss leads.', targets: [{ kind: 'step', id: s1 }] });
    const board = await dev(PRODUCT, 'board.get', { workspace: 'sales' });
    const box = board.steps.find((s) => s.id === s1);
    expect(box.sourceIds).toEqual([src.id]);
    expect(box.tickets).toEqual([expect.objectContaining({ number: t.number, title: 'Faster lead alerts', status: 'open' })]);
  });

  it('works through the connector, and only for those who hold the key', async () => {
    await fails(dev(SUPPORT, 'board.get', { workspace: 'sales' }), /permission_required/);
    await fails(dev(PRODUCT, 'board.nothing', {}), /unknown_operation/);
    await fails(dev(PRODUCT, 'board.get', { workspace: 'nowhere' }), /workspace_not_found/);
    await fails(as(PRODUCT, 'aal2', `SELECT control_private.hq_dev_board('${PRODUCT}', 'app', 'board.get', '{"workspace":"sales"}')`), /permission denied/);
  });

  it('refuses frame sizes out of bounds in words, unrates a process whose last step moved away, refuses a stale text save and changes a box\'s kind', async () => {
    await fails(dev(PRODUCT, 'board.place', { items: [{ kind: 'process', id: p1, x: 0, y: 0, w: 10 }] }), /invalid_w/);
    await fails(dev(PRODUCT, 'board.process_add', { workspace: 'sales', title: 'Tiny one', h: 5 }), /invalid_h/);
    const lone = (await dev(PRODUCT, 'board.process_add', { workspace: 'sales', title: 'Lonely' })).id;
    const only = (await dev(PRODUCT, 'board.step_add', { processId: lone, title: 'The only step' })).id;
    await dev(PRODUCT, 'process.save', { id: lone, status: 'works' });
    await dev(PRODUCT, 'board.place', { items: [{ kind: 'step', id: only, x: 100, y: 100, processId: p1 }] });
    expect((await dev(PRODUCT, 'board.get', { workspace: 'sales' })).processes.find((p) => p.id === lone).status).toBeNull();
    const box = (await dev(PRODUCT, 'board.get', { workspace: 'sales' })).steps.find((s) => s.id === only);
    const turned = await dev(PRODUCT, 'board.text', { kind: 'step', id: only, boxKind: 'decide', title: 'Ready?', version: box.version });
    expect([turned.kind, turned.title]).toEqual(['decide', 'Ready?']);
    await fails(dev(PRODUCT, 'board.text', { kind: 'step', id: only, title: 'Old copy', version: box.version }), /version_conflict/);
    await fails(dev(PRODUCT, 'board.text', { kind: 'step', id: only, boxKind: 'circle' }), /invalid_boxKind/);
    await dev(PRODUCT, 'process.delete', { id: lone });
  });

  it('records where the map of each process stands, lists a workspace and counts every workspace', async () => {
    // Owner decision 2026-12-02: a process keeps the map's two stages; the work stages belong to flows.
    const fresh = (await dev(PRODUCT, 'board.get', { workspace: 'sales' })).processes.find((p) => p.id === p1);
    expect(fresh.stage).toBe('mapping');
    const moved = await dev(PRODUCT, 'board.stage', { id: p1, stage: 'mapped', version: fresh.version });
    expect(moved.stage).toBe('mapped');
    expect(moved.stageAt).toBeTruthy();
    await fails(dev(PRODUCT, 'board.stage', { id: p1, stage: 'mapping', version: fresh.version }), /version_conflict/);
    await fails(dev(PRODUCT, 'board.stage', { id: p1, stage: 'testing' }), /stage_moved_to_flows/);
    await fails(dev(PRODUCT, 'board.stage', { id: p1, stage: 'done' }), /invalid_stage/);
    await fails(dev(SUPPORT, 'board.stage', { id: p1, stage: 'mapping' }), /permission_required/);
    const rows = await dev(PRODUCT, 'board.list', { workspace: 'sales' });
    const row = rows.find((r) => r.id === p1);
    expect(row).toEqual(expect.objectContaining({ stage: 'mapped', steps: expect.any(Number), stepsWithScreens: expect.any(Number), sources: expect.any(Number), openTickets: expect.any(Number), flows: [] }));
    const overview = await dev(PRODUCT, 'board.overview', {});
    const sales = overview.find((w) => w.key === 'sales');
    expect(sales.stages.mapped).toBeGreaterThanOrEqual(1);
    expect(Object.keys(sales.stages).sort()).toEqual(['mapped', 'mapping']);
    expect(sales.processes).toBe(rows.length);
    const audit = (await db.query(`SELECT detail FROM public.fleet_audit WHERE action = 'hq_dev_process_stage' ORDER BY id DESC LIMIT 1`)).rows[0];
    expect(audit.detail).toMatchObject({ stage: 'mapped', via: 'app' });
  });

  it('deletes a process with its boxes and arrows, keeping the other process\'s boxes', async () => {
    await dev(PRODUCT, 'process.delete', { id: p2 });
    const board = await dev(PRODUCT, 'board.get', { workspace: 'sales' });
    expect(board.steps.some((s) => s.id === s2 || s.id === s3)).toBe(false);
    expect(board.steps.some((s) => s.id === s1)).toBe(true);
    expect(board.links).toEqual([]);
  });

  it('deletes a former parent without its former sub-process', async () => {
    await dev(PRODUCT, 'process.delete', { id: LEGACY_A });
    const board = await dev(PRODUCT, 'board.get', { workspace: 'marketing' });
    expect(board.processes.map((p) => p.id)).toEqual([LEGACY_B]);
    expect(board.steps.map((s) => s.id)).toEqual([LEGACY_S4]);
  });
});

describe('connector tokens', () => {
  it('works only with a live token of an operator who still holds the key', async () => {
    const made = (await as(PRODUCT, 'aal2', `SELECT public.hq_dev_token_create('Claude', 90) AS r`))[0].r;
    expect((await connector(made.token, 'whoami')).operator).toBe('product@example.test');
    expect(await connector(made.token, 'workspaces.list')).toHaveLength(12);
    const stored = (await db.query(`SELECT token_hash FROM public.hq_dev_tokens WHERE id = $1`, [made.id])).rows[0].token_hash;
    expect(stored).toBe(createHash('sha256').update(made.token).digest('hex'));
    await fails(connector('hqd_' + '0'.repeat(64), 'workspaces.list'), /invalid_token/);
    await fails(as(PRODUCT, 'aal2', `SELECT public.hq_dev_connector('${made.token}', 'workspaces.list', '{}')`), /permission denied/);
    await fails(as(PRODUCT, 'aal1', `SELECT public.hq_dev_token_create('Claude', 90)`), /second_factor_required/);
    const listed = (await as(PRODUCT, 'aal2', 'SELECT public.hq_dev_tokens_list() AS r'))[0].r;
    expect(listed[0]).not.toHaveProperty('token');
    // Someone else's token cannot be revoked; the owner's own can.
    await fails(as(OWNER, 'aal2', `SELECT public.hq_dev_token_revoke('${made.id}')`), /token_not_found/);
    await as(PRODUCT, 'aal2', `SELECT public.hq_dev_token_revoke('${made.id}')`);
    await fails(connector(made.token, 'workspaces.list'), /invalid_token/);
    // Losing the key closes every token.
    const second = (await as(PRODUCT, 'aal2', `SELECT public.hq_dev_token_create('Claude 2', 90) AS r`))[0].r;
    await db.query(`DELETE FROM public.fleet_operator_permissions WHERE user_id = $1 AND key = 'hq.dev.use'`, [PRODUCT]);
    await fails(connector(second.token, 'workspaces.list'), /invalid_token/);
    await db.query(`INSERT INTO public.fleet_operator_permissions(user_id, key) VALUES ($1, 'hq.dev.use')`, [PRODUCT]);
  });
});

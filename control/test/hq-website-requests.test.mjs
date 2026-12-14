// Website meeting-request intake and HQ operator rules, tested locally with the full control chain.
import { PGlite } from '@electric-sql/pglite';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

const MIGRATIONS = fileURLToPath(new URL('../supabase/migrations/', import.meta.url));
const MIGRATION = '20261117000100_hq_website_requests.sql';
// A later migration that references the requests table, or builds on HQ sales (which does), runs after it.
const needsRequests = (name) => /REFERENCES public\.hq_website_requests|public\.hq_sales_prospects/.test(readFileSync(`${MIGRATIONS}${name}`, 'utf8'));
const OWNER = '00000000-0000-4000-8000-000000000301';
const VIEWER = '00000000-0000-4000-8000-000000000302';
const NO_VIEW = '00000000-0000-4000-8000-000000000303';
const RANDOM_ID = '00000000-0000-4000-8000-000000000399';
const SECRET = 'synthetic-website-intake-secret';
const SECRET_HASH = createHash('sha256').update(SECRET, 'utf8').digest('hex');
const db = new PGlite();
let serial = 0;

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

async function anon(sql, params = []) {
  await db.exec('SET ROLE anon');
  try {
    return (await db.query(sql, params)).rows;
  } finally {
    await db.exec('RESET ROLE');
  }
}

async function refusal(promise, code, message, detail) {
  const error = await promise.then(
    () => { throw new Error(`Expected ${message}`); },
    (cause) => cause,
  );
  expect(error).toMatchObject({ code, message });
  if (detail !== undefined) expect(error.detail).toBe(detail);
  expect(String(error.detail ?? '')).not.toContain(SECRET);
}

function valid(overrides = {}) {
  serial += 1;
  return {
    lang: 'en', name: 'Visitor Example', company: 'Example Company', role: null,
    email: `visitor-${serial}@example.com`, phone: null, projects: '1-2',
    contact_via: [], departments: [], message: `Meeting question ${serial}`, client_hash: null,
    ...overrides,
  };
}

async function submit(request, secret = SECRET) {
  const [row] = await anon('SELECT public.hq_website_request_submit($1, $2::jsonb) AS r', [secret, JSON.stringify(request)]);
  return row.r;
}

async function invalid(request, field) {
  await refusal(submit(request), '22023', 'invalid_request', field);
}

async function seedRows(count, hash = null, age = `now()`) {
  await db.query(`INSERT INTO public.hq_website_requests(lang, name, company, email, projects, received_at, client_hash)
    SELECT 'en', 'Seed Visitor', 'Seed Company', 'seed-' || gs || '@example.com', '1-2', ${age}, $1
    FROM generate_series(1, $2) gs`, [hash, count]);
}

beforeAll(async () => {
  await db.exec(`
    CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
    CREATE SCHEMA storage;
    CREATE TABLE storage.buckets(id text PRIMARY KEY,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
    CREATE TABLE storage.objects(id uuid DEFAULT gen_random_uuid(),bucket_id text,name text);
    ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
    GRANT USAGE ON SCHEMA storage TO authenticated,anon,service_role;
    GRANT SELECT ON storage.objects TO authenticated;
    CREATE SCHEMA auth;
    CREATE TABLE auth.users(id uuid PRIMARY KEY);
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS
      $$ SELECT nullif(current_setting('test.auth_uid', true), '')::uuid $$;
    CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS
      $$ SELECT coalesce(nullif(current_setting('test.jwt', true), ''), '{}')::jsonb $$;
    GRANT USAGE ON SCHEMA public, auth TO anon, authenticated, service_role;
  `);
  const files = readdirSync(MIGRATIONS).filter((name) => name.endsWith('.sql')).sort();
  // Later migrations that reference the requests table (HQ sales links a company to its request) run after it.
  const later = files.filter((name) => name > MIGRATION);
  for (const file of files.filter((name) => name < MIGRATION || (name > MIGRATION && !needsRequests(name)))) {
    await db.exec(readFileSync(`${MIGRATIONS}${file}`, 'utf8'));
  }
  await db.exec(`
    INSERT INTO auth.users VALUES ('${OWNER}');
    INSERT INTO public.fleet_operators(user_id, email) VALUES ('${OWNER}', 'owner@example.test');
    INSERT INTO public.fleet_operator_permissions(user_id, key) VALUES ('${OWNER}', 'hq.tickets.manage');
  `);
  await db.exec(readFileSync(`${MIGRATIONS}${MIGRATION}`, 'utf8'));
  for (const file of later.filter(needsRequests)) await db.exec(readFileSync(`${MIGRATIONS}${file}`, 'utf8'));
  await db.exec(`
    INSERT INTO auth.users VALUES ('${VIEWER}'), ('${NO_VIEW}');
    INSERT INTO public.fleet_operators(user_id, email) VALUES
      ('${VIEWER}', 'viewer@example.test'), ('${NO_VIEW}', 'no-view@example.test');
    INSERT INTO public.fleet_operator_permissions(user_id, key) VALUES
      ('${VIEWER}', 'hq.requests.view'), ('${NO_VIEW}', 'hq.tickets.manage');
  `);
}, 120_000);

beforeEach(async () => {
  await db.query('DELETE FROM public.hq_website_requests');
  await db.query(`INSERT INTO public.control_settings(key, value) VALUES ('website_intake_secret_sha256', $1)
    ON CONFLICT (key) DO UPDATE SET value = excluded.value`, [SECRET_HASH]);
});

afterAll(async () => { await db.close(); });

describe('website intake secret and permissions', () => {
  it('closes without a hash, refuses wrong or missing secrets, and allows only anon or service to submit', async () => {
    await db.query("UPDATE public.control_settings SET value = '' WHERE key = 'website_intake_secret_sha256'");
    await refusal(submit(valid()), '42501', 'intake_closed');
    await db.query('UPDATE public.control_settings SET value = $1 WHERE key = $2', [SECRET_HASH, 'website_intake_secret_sha256']);
    await refusal(submit(valid(), 'wrong-secret'), '42501', 'intake_refused');
    await refusal(submit(valid(), null), '42501', 'intake_refused');
    await refusal(as(OWNER, 'aal2', 'SELECT public.hq_website_request_submit($1, $2::jsonb)', [SECRET, JSON.stringify(valid())]),
      '42501', /permission denied/);
    const result = await submit(valid());
    expect(result.ok).toBe(true);
    expect(Number.isInteger(Number(result.number))).toBe(true);
    const [setting] = (await db.query("SELECT value FROM public.control_settings WHERE key = 'website_intake_secret_sha256'")).rows;
    expect(setting.value).toBe(SECRET_HASH);
    expect(setting.value).not.toContain(SECRET);
  });

  it('seeds both keys from active ticket managers and enforces view and manage separately', async () => {
    const seeded = (await db.query('SELECT key FROM public.fleet_operator_permissions WHERE user_id = $1 ORDER BY key', [OWNER])).rows;
    expect(seeded.map((row) => row.key)).toEqual(['hq.requests.manage', 'hq.requests.view', 'hq.tickets.manage']);
    await refusal(as(NO_VIEW, 'aal2', 'SELECT public.hq_website_requests()'), '42501', 'permission_required');
    await submit(valid());
    const [list] = await as(VIEWER, 'aal2', 'SELECT public.hq_website_requests() AS r');
    expect(list.r.items).toHaveLength(1);
    const id = list.r.items[0].id;
    await refusal(as(VIEWER, 'aal2', 'SELECT public.hq_website_request_update($1, $2, $3)', [id, 'contacted', 'No']), '42501', 'permission_required');
    await refusal(as(VIEWER, 'aal2', 'SELECT public.hq_website_request_delete($1, $2)', [id, 'Spam request']), '42501', 'permission_required');
  });

  it('keeps the table and operator functions away from anonymous callers', async () => {
    await refusal(anon('SELECT * FROM public.hq_website_requests'), '42501', /permission denied/);
    await refusal(anon('SELECT public.hq_website_requests()'), '42501', /permission denied/);
    await refusal(anon('SELECT public.hq_website_request_update($1, $2, $3)', [RANDOM_ID, 'closed', 'note']), '42501', /permission denied/);
    await refusal(anon('SELECT public.hq_website_request_delete($1, $2)', [RANDOM_ID, 'Spam request']), '42501', /permission denied/);
    await refusal(as(OWNER, 'aal2', 'SELECT * FROM public.hq_website_requests'), '42501', /permission denied/);
  });
});

describe('website intake validation and normalisation', () => {
  it('validates the request object and every required string and enum', async () => {
    await invalid(null, 'request');
    await invalid([], 'request');
    await invalid(valid({ lang: 'fr' }), 'lang');
    await invalid(valid({ lang: 1 }), 'lang');
    await invalid(valid({ name: ' A ' }), 'name');
    await invalid(valid({ name: 'x'.repeat(121) }), 'name');
    await invalid(valid({ name: 12 }), 'name');
    await invalid(valid({ company: ' ' }), 'company');
    await invalid(valid({ company: 'x'.repeat(161) }), 'company');
    await invalid(valid({ company: null }), 'company');
    await invalid(valid({ email: 'not-an-email' }), 'email');
    await invalid(valid({ email: `${'x'.repeat(195)}@x.com` }), 'email');
    await invalid(valid({ email: 4 }), 'email');
    await invalid(valid({ projects: '11+' }), 'projects');
    await invalid(valid({ projects: null }), 'projects');
    const { lang, name, company, email, projects, ...missing } = valid();
    await invalid(missing, 'lang');
    await invalid({ ...valid(), name: undefined }, 'name');
    await invalid({ ...valid(), company: undefined }, 'company');
    await invalid({ ...valid(), email: undefined }, 'email');
    await invalid({ ...valid(), projects: undefined }, 'projects');
  });

  it('validates every optional field, array item, length and character rule without echoing values', async () => {
    await invalid(valid({ role: 7 }), 'role');
    await invalid(valid({ role: 'x'.repeat(121) }), 'role');
    await invalid(valid({ phone: '05ABC' }), 'phone');
    await invalid(valid({ phone: '1'.repeat(41) }), 'phone');
    await invalid(valid({ phone: false }), 'phone');
    await invalid(valid({ message: {} }), 'message');
    await invalid(valid({ message: 'x'.repeat(2001) }), 'message');
    await invalid(valid({ client_hash: 8 }), 'client_hash');
    await invalid(valid({ client_hash: 'xyz' }), 'client_hash');
    await invalid(valid({ client_hash: 'g'.repeat(64) }), 'client_hash');
    await invalid(valid({ contact_via: 'email' }), 'contact_via');
    await invalid(valid({ contact_via: ['email', 'sms'] }), 'contact_via');
    await invalid(valid({ contact_via: [1] }), 'contact_via');
    await invalid(valid({ departments: {} }), 'departments');
    await invalid(valid({ departments: ['unknown'] }), 'departments');
    await invalid(valid({ departments: [null] }), 'departments');
  });

  it('trims fields, lower-cases email and hashes, empties optional strings, and de-duplicates arrays in first-use order', async () => {
    const hash = 'A'.repeat(64);
    const result = await submit(valid({
      lang: 'ar', name: '  زائر تجريبي  ', company: '  شركة تجريبية  ', role: '  مدير  ',
      email: '  PERSON@EXAMPLE.COM ', phone: ' 05 0000 0101 ', projects: '3-5',
      contact_via: ['whatsapp', 'email', 'whatsapp', 'call', 'email'],
      departments: ['sales', 'marketing', 'sales', 'hr', 'marketing'],
      message: '  السطر الأول\nالسطر الثاني  ', client_hash: hash, status: 'closed', note: 'not accepted from a visitor', unknown: 'ignored',
    }));
    const [row] = (await db.query('SELECT * FROM public.hq_website_requests WHERE number = $1', [result.number])).rows;
    expect(row).toMatchObject({
      lang: 'ar', name: 'زائر تجريبي', company: 'شركة تجريبية', role: 'مدير', email: 'person@example.com',
      phone: '05 0000 0101', projects: '3-5', contact_via: ['whatsapp', 'email', 'call'],
      departments: ['sales', 'marketing', 'hr'], message: 'السطر الأول\nالسطر الثاني', client_hash: hash.toLowerCase(),
      status: 'new', note: null, handled_by: null,
    });
    expect(row.received_at).toBeTruthy();
    expect(row.updated_at).toBeTruthy();

    const empty = await submit(valid({ role: '  ', phone: ' ', message: '  ', contact_via: null, departments: null, client_hash: ' ' }));
    const [optional] = (await db.query('SELECT * FROM public.hq_website_requests WHERE number = $1', [empty.number])).rows;
    expect(optional).toMatchObject({ role: null, phone: null, message: null, contact_via: [], departments: [], client_hash: null });
  });

  it('accepts all ten departments once and enforces the table array and hash constraints directly', async () => {
    const departments = ['sales', 'marketing', 'projects', 'property', 'finance', 'procurement', 'legal', 'hr', 'brokers', 'portals'];
    const result = await submit(valid({ departments: [...departments, ...departments] }));
    const [row] = (await db.query('SELECT departments FROM public.hq_website_requests WHERE number = $1', [result.number])).rows;
    expect(row.departments).toEqual(departments);
    await refusal(db.query(`INSERT INTO public.hq_website_requests(lang, name, company, email, projects, departments)
      VALUES ('en', 'Direct Visitor', 'Direct Company', 'direct@example.com', '1-2', ARRAY['sales', 'sales'])`),
      '23514', /hq_array_unique|check constraint/);
    await refusal(db.query(`INSERT INTO public.hq_website_requests(lang, name, company, email, projects, client_hash)
      VALUES ('en', 'Direct Visitor', 'Direct Company', 'direct2@example.com', '1-2', 'ABC')`),
      '23514', /client_hash|check constraint/);
  });
});

describe('website intake repeats and rate limits', () => {
  it('returns the same number for identical normalized requests, including null messages', async () => {
    const [auditBaseline] = (await db.query("SELECT count(*)::integer AS n FROM public.fleet_audit WHERE action = 'website_request_received'")).rows;
    const first = await submit(valid({ email: 'REPEAT@EXAMPLE.COM', message: '  Same message  ' }));
    const second = await submit(valid({ email: 'repeat@example.com', message: 'Same message' }));
    expect(second.number).toBe(first.number);
    expect((await db.query('SELECT count(*)::integer AS n FROM public.hq_website_requests')).rows[0].n).toBe(1);
    const nullFirst = await submit(valid({ email: 'null-repeat@example.com', message: null }));
    const nullSecond = await submit(valid({ email: 'null-repeat@example.com', message: ' ' }));
    expect(nullSecond.number).toBe(nullFirst.number);
    expect((await db.query('SELECT count(*)::integer AS n FROM public.hq_website_requests')).rows[0].n).toBe(2);
    const [receivedAudits] = (await db.query("SELECT count(*)::integer AS n FROM public.fleet_audit WHERE action = 'website_request_received'")).rows;
    expect(receivedAudits.n).toBe(auditBaseline.n + 2);
  });

  it('inserts a corrected resubmission when any normalized visitor field changes', async () => {
    const base = valid({
      name: 'Same Visitor', company: 'Same Company', role: null, email: 'corrected@example.com', phone: null,
      projects: '1-2', contact_via: ['email'], departments: ['sales'], message: 'Original message',
    });
    const first = await submit(base);
    const variants = [
      { name: 'Corrected Visitor' }, { company: 'Corrected Company' }, { role: 'Director' },
      { email: 'different@example.com' }, { phone: '05 0000 0101' }, { projects: '3-5' },
      { contact_via: ['whatsapp'] }, { departments: ['marketing'] }, { message: 'Corrected message' },
    ];
    for (const change of variants) {
      const result = await submit({ ...base, ...change });
      expect(result.number, JSON.stringify(change)).not.toBe(first.number);
    }
    expect((await db.query('SELECT count(*)::integer AS n FROM public.hq_website_requests')).rows[0].n).toBe(variants.length + 1);
    expect((await submit(base)).number).toBe(first.number);
    expect((await db.query('SELECT count(*)::integer AS n FROM public.hq_website_requests')).rows[0].n).toBe(variants.length + 1);
  });

  it('allows three requests per hash in ten minutes and refuses the fourth', async () => {
    const client_hash = 'b'.repeat(64);
    for (let index = 0; index < 3; index += 1) await submit(valid({ client_hash }));
    await refusal(submit(valid({ client_hash })), 'P0001', 'rate_limited');
    expect((await db.query('SELECT count(*)::integer AS n FROM public.hq_website_requests')).rows[0].n).toBe(3);
    await db.query("UPDATE public.hq_website_requests SET received_at = now() - interval '11 minutes'");
    const fourth = await submit(valid({ client_hash }));
    expect(fourth.ok).toBe(true);
  });

  it('allows ten requests per hash in 24 hours and refuses the eleventh', async () => {
    const client_hash = 'c'.repeat(64);
    await seedRows(10, client_hash, `now() - interval '1 hour'`);
    await refusal(submit(valid({ client_hash })), 'P0001', 'rate_limited');
    expect((await db.query('SELECT count(*)::integer AS n FROM public.hq_website_requests')).rows[0].n).toBe(10);
  });

  it('does not apply a per-hash limit to a missing hash', async () => {
    for (let index = 0; index < 4; index += 1) await submit(valid());
    expect((await db.query('SELECT count(*)::integer AS n FROM public.hq_website_requests')).rows[0].n).toBe(4);
  });

  it('allows 300 requests in total in 24 hours and refuses the next one', async () => {
    await seedRows(300);
    await refusal(submit(valid()), 'P0001', 'rate_limited');
    expect((await db.query('SELECT count(*)::integer AS n FROM public.hq_website_requests')).rows[0].n).toBe(300);
    await db.query("UPDATE public.hq_website_requests SET received_at = now() - interval '25 hours'");
    const afterWindow = await submit(valid());
    expect(afterWindow.ok).toBe(true);
  });
});

describe('HQ website request handling', () => {
  it('lists counts and camel-case fields, filters statuses, updates with audit privacy, and clears notes', async () => {
    const first = await submit(valid({ email: 'private-person@example.com', name: 'Private Person', company: 'Private Company', message: 'Private message' }));
    await submit(valid({ email: 'second@example.com' }));
    await refusal(as(OWNER, 'aal2', "SELECT public.hq_website_requests('wrong')"), '22023', 'invalid_status');
    const [before] = await as(OWNER, 'aal2', 'SELECT public.hq_website_requests() AS r');
    expect(before.r.counts).toMatchObject({ new: 2, contacted: 0, meeting_set: 0, closed: 0, spam: 0 });
    expect(before.r.items[0]).toMatchObject({ receivedAt: expect.any(String), contactVia: [], departments: [], handledByEmail: null });
    expect(before.r.items[0]).not.toHaveProperty('clientHash');
    const id = before.r.items.find((item) => item.email === 'private-person@example.com').id;
    await refusal(as(OWNER, 'aal2', 'SELECT public.hq_website_request_update($1, $2, $3)', [id, 'wrong', null]), '22023', 'invalid_status');
    await refusal(as(OWNER, 'aal2', 'SELECT public.hq_website_request_update($1, $2, $3)', [id, null, 'x'.repeat(2001)]), '22023', 'invalid_note');
    const [updated] = await as(OWNER, 'aal2', 'SELECT public.hq_website_request_update($1, $2, $3) AS r', [id, 'contacted', 'Internal only']);
    expect(updated.r).toMatchObject({ ok: true, number: first.number, status: 'contacted' });
    const [contacted] = await as(OWNER, 'aal2', "SELECT public.hq_website_requests('contacted') AS r");
    expect(contacted.r.items).toHaveLength(1);
    expect(contacted.r.items[0]).toMatchObject({ id, note: 'Internal only', handledBy: OWNER, handledByEmail: 'owner@example.test', status: 'contacted' });
    expect(contacted.r.counts).toMatchObject({ new: 1, contacted: 1 });
    await as(OWNER, 'aal2', 'SELECT public.hq_website_request_update($1, NULL, NULL)', [id]);
    const [unchanged] = await as(OWNER, 'aal2', "SELECT public.hq_website_requests('contacted') AS r");
    expect(unchanged.r.items[0].note).toBe('Internal only');
    await as(OWNER, 'aal2', "SELECT public.hq_website_request_update($1, NULL, '')", [id]);
    const [cleared] = await as(OWNER, 'aal2', "SELECT public.hq_website_requests('contacted') AS r");
    expect(cleared.r.items[0].note).toBeNull();
    const audits = (await db.query("SELECT slug, detail FROM public.fleet_audit WHERE action = 'website_request_updated' ORDER BY id")).rows;
    for (const audit of audits) {
      expect(audit.slug).toBeNull();
      expect(Object.keys(audit.detail).sort()).toEqual(['after', 'before', 'number']);
      expect(JSON.stringify(audit.detail)).not.toMatch(/Private Person|Private Company|private-person|Private message|Internal only/);
    }
    await refusal(as(OWNER, 'aal2', 'SELECT public.hq_website_request_update($1, $2, $3)', [RANDOM_ID, 'closed', null]), 'P0002', 'request_not_found');
  });

  it('accepts only coded delete reasons and audits no free text or visitor personal data', async () => {
    for (const reason of ['data_deletion', 'spam', 'test', 'duplicate']) {
      await submit(valid({ email: `${reason}@example.com`, name: 'Delete Person', company: 'Delete Company', message: 'Delete message' }));
      const [list] = await as(OWNER, 'aal2', 'SELECT public.hq_website_requests() AS r');
      const id = list.r.items[0].id;
      if (reason === 'data_deletion') {
        await refusal(as(OWNER, 'aal2', 'SELECT public.hq_website_request_delete($1, $2)', [id, ' ']), '22023', 'invalid_reason');
        await refusal(as(OWNER, 'aal2', 'SELECT public.hq_website_request_delete($1, $2)', [id, 'Visitor deletion request']), '22023', 'invalid_reason');
        await refusal(as(OWNER, 'aal2', 'SELECT public.hq_website_request_delete($1, $2)', [id, 'DATA_DELETION']), '22023', 'invalid_reason');
      }
      const [removed] = await as(OWNER, 'aal2', 'SELECT public.hq_website_request_delete($1, $2) AS r', [id, reason]);
      expect(removed.r).toMatchObject({ ok: true, deleted: true });
      const [audit] = (await db.query("SELECT slug, detail FROM public.fleet_audit WHERE action = 'website_request_deleted' ORDER BY id DESC LIMIT 1")).rows;
      expect(audit.slug).toBeNull();
      expect(audit.detail).toEqual({ number: removed.r.number, reason });
      expect(JSON.stringify(audit.detail)).not.toMatch(/Delete Person|Delete Company|delete-person|Delete message/);
      await refusal(as(OWNER, 'aal2', 'SELECT public.hq_website_request_delete($1, $2)', [id, reason]), 'P0002', 'request_not_found');
    }
    expect((await db.query('SELECT count(*)::integer AS n FROM public.hq_website_requests')).rows[0].n).toBe(0);
    const received = (await db.query("SELECT actor, slug, detail FROM public.fleet_audit WHERE action = 'website_request_received' ORDER BY id DESC LIMIT 4")).rows;
    expect(received).toHaveLength(4);
    for (const audit of received) {
      expect(audit.actor).toBe('website');
      expect(audit.slug).toBeNull();
      expect(Object.keys(audit.detail).sort()).toEqual(['lang', 'number']);
      expect(JSON.stringify(audit.detail)).not.toMatch(/Delete Person|Delete Company|delete-person|Delete message/);
    }
  });

  it('purges only expired spam and closed requests, audits one count, and skips empty audits', async () => {
    const oldSpam = await submit(valid({ email: 'old-spam@example.com' }));
    const recentSpam = await submit(valid({ email: 'recent-spam@example.com' }));
    const oldClosed = await submit(valid({ email: 'old-closed@example.com' }));
    const recentClosed = await submit(valid({ email: 'recent-closed@example.com' }));
    const oldNew = await submit(valid({ email: 'old-new@example.com' }));
    await db.query(`UPDATE public.hq_website_requests SET status = 'spam', received_at = now() - interval '31 days' WHERE number = $1`, [oldSpam.number]);
    await db.query(`UPDATE public.hq_website_requests SET status = 'spam', received_at = now() - interval '29 days', updated_at = now() - interval '13 months' WHERE number = $1`, [recentSpam.number]);
    await db.query(`UPDATE public.hq_website_requests SET status = 'closed', updated_at = now() - interval '13 months' WHERE number = $1`, [oldClosed.number]);
    await db.query(`UPDATE public.hq_website_requests SET status = 'closed', received_at = now() - interval '2 years', updated_at = now() - interval '11 months' WHERE number = $1`, [recentClosed.number]);
    await db.query(`UPDATE public.hq_website_requests SET received_at = now() - interval '2 years', updated_at = now() - interval '13 months' WHERE number = $1`, [oldNew.number]);
    const [purge] = (await db.query('SELECT control_private.hq_website_requests_purge() AS n')).rows;
    expect(purge.n).toBe(2);
    const remaining = (await db.query('SELECT number FROM public.hq_website_requests ORDER BY number')).rows.map((row) => row.number);
    expect(remaining).toEqual([recentSpam.number, recentClosed.number, oldNew.number].sort((a, b) => a - b));
    const audits = (await db.query("SELECT actor, slug, detail FROM public.fleet_audit WHERE action = 'website_requests_purged' ORDER BY id")).rows;
    expect(audits).toHaveLength(1);
    expect(audits[0].actor).toBe('system');
    expect(audits[0].slug).toBeNull();
    expect(audits[0].detail).toEqual({ count: 2 });
    const [empty] = (await db.query('SELECT control_private.hq_website_requests_purge() AS n')).rows;
    expect(empty.n).toBe(0);
    expect((await db.query("SELECT count(*)::integer AS n FROM public.fleet_audit WHERE action = 'website_requests_purged'")).rows[0].n).toBe(1);
  });

  it('keeps every new function security definer with a fixed search path', async () => {
    const rows = (await db.query(`SELECT p.proname, p.prosecdef, p.proconfig FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE p.proname IN ('hq_website_request_submit', 'hq_website_requests', 'hq_website_request_update', 'hq_website_request_delete', 'hq_website_requests_purge')`)).rows;
    expect(rows).toHaveLength(5);
    for (const row of rows) {
      expect(row.prosecdef, row.proname).toBe(true);
      expect(String(row.proconfig), row.proname).toContain('search_path=pg_catalog, public, control_private, pg_temp');
    }
  });
});

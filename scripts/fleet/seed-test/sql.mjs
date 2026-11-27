import { MALE, FEMALE, FAMILY, COMPANY_WORDS, COMPANY_KINDS, DISTRICTS, CITIES, PROJECT_WORDS, NOTES } from './fake.mjs';

/**
 * SQL helpers for the TEST seed. Every part runs in one transaction that first proves the
 * database is the TEST company, then acts as one existing reviewer account through the same
 * claims and role the browser uses, so permissions, triggers, versions and history apply.
 * Rows are generated in the database by session-only helpers, so a part stays a few KB at any
 * volume and needs no new table or function in the company's schema.
 */

/** A SQL string literal. */
export function text(value) {
  return `'${String(value).replace(/'/g, "''")}'`;
}

/** A jsonb literal, dollar-quoted with a tag the payload cannot contain. */
export function json(value) {
  const body = JSON.stringify(value);
  let tag = 'seed_json';
  while (body.includes(`$${tag}$`)) tag += '_';
  return `$${tag}$${body}$${tag}$::jsonb`;
}

/**
 * The opening guard. The TEST database stores its own address in the vault (`app_origin`);
 * its first host label must be the registry's test slug. Anything else stops the part.
 */
export function guard(slug) {
  if (!/^[a-z0-9-]+$/.test(slug)) throw new Error('Unexpected test slug.');
  return `DO $seed_guard$
BEGIN
  IF (SELECT split_part(split_part(decrypted_secret, '://', 2), '.', 1) FROM vault.decrypted_secrets WHERE name = 'app_origin') IS DISTINCT FROM ${text(slug)} THEN
    RAISE EXCEPTION 'seed-test: this database is not the % company', ${text(slug)};
  END IF;
END
$seed_guard$;`;
}

/** Continue the transaction as another existing, active account (role stays authenticated). */
export function switchActor(actorName) {
  return `SELECT set_config('request.jwt.claims', json_build_object(
  'sub', (SELECT auth_uid FROM public.users WHERE name_en = ${text(actorName)} AND is_active AND auth_uid IS NOT NULL),
  'role', 'authenticated')::text, true);
DO $seed_actor$
BEGIN
  IF nullif(current_setting('request.jwt.claims', true)::jsonb ->> 'sub', '') IS NULL THEN
    RAISE EXCEPTION 'seed-test: the acting account % is missing or inactive', ${text(actorName)};
  END IF;
END
$seed_actor$;`;
}

/** Acts as an existing, active account for the rest of the transaction. */
export function actAs(actorName) {
  return `${switchActor(actorName)}
SET LOCAL ROLE authenticated;`;
}

const POOLS = { male: MALE, female: FEMALE, family: FAMILY, company_word: COMPANY_WORDS, company_kind: COMPANY_KINDS,
  district: DISTRICTS, city: CITIES, project: PROJECT_WORDS, note: NOTES };
const AREAS = '201,202,203,205,206,207,208,209,210,212,213,214,215,216,217,218,219,224,225,228,229,231,234,239,240,248,251,252,253,254,256,260,262,267,269,270,272,276,281,301';

/**
 * Session-only helpers (pg_temp), created by the connection's own role inside the part's
 * transaction before it acts as the reviewer account. They vanish at commit or rollback.
 *
 *   seed_tag() text            seed_anchor() date        seed_day(offset) date
 *   seed_at(offset, hour) timestamptz (Riyadh)           seed_int(lo, hi) int
 *   seed_amount(lo, hi, step) numeric                    seed_chance(p) boolean
 *   seed_pick(anyarray) anyelement                       seed_pool(kind) jsonb {ar,en}
 *     kinds: male female family company_word company_kind district city project note
 *   seed_phone(i) text — fiction ranges only (UK 07700 900xxx, US 555-01xx)
 *   seed_person(i) jsonb {name_ar,name_en,first_ar,first_en,family_ar,family_en,female,phone,email}
 *   seed_company(i) jsonb {name_ar,name_en,phone,email,trade_ar,trade_en}
 *   seed_national_id(citizen) text    seed_note_ar(text) text    seed_note_en(text) text
 *   seed_workspace(kind) uuid         seed_member(kind) uuid
 *   seed_members(kind) uuid[] — users.id of that workspace's "Review · …" test accounts only, or
 *     "Review · System owner" when it has none. Fake work is never assigned to a real person.
 *   seed_user(name_en) uuid (users.id of an existing active account)
 */
export function prelude({ tag, anchor, seed }) {
  if (!/^seed-[a-z0-9]{1,12}$/.test(tag)) throw new Error('Bad tag.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(anchor)) throw new Error('Bad anchor.');
  if (!/^-?[01](\.\d+)?$/.test(String(seed))) throw new Error('Bad seed.');
  const rows = Object.entries(POOLS).flatMap(([kind, list]) => list.map(([ar, en]) => `(${text(kind)},${text(ar)},${text(en)})`));
  return `SELECT set_config('seed.tag', ${text(tag)}, true), set_config('seed.anchor', ${text(anchor)}, true), setseed(${seed});
DROP TABLE IF EXISTS pg_temp.seed_pool;
CREATE TEMP TABLE seed_pool (kind text, ar text, en text) ON COMMIT DROP;
INSERT INTO seed_pool VALUES ${rows.join(',')};
CREATE OR REPLACE FUNCTION pg_temp.seed_tag() RETURNS text LANGUAGE sql STABLE AS $f$ SELECT current_setting('seed.tag') $f$;
CREATE OR REPLACE FUNCTION pg_temp.seed_anchor() RETURNS date LANGUAGE sql STABLE AS $f$ SELECT current_setting('seed.anchor')::date $f$;
CREATE OR REPLACE FUNCTION pg_temp.seed_day(o int) RETURNS date LANGUAGE sql STABLE AS $f$ SELECT current_setting('seed.anchor')::date + o $f$;
CREATE OR REPLACE FUNCTION pg_temp.seed_at(o int, h int DEFAULT 10) RETURNS timestamptz LANGUAGE sql STABLE AS $f$ SELECT ((current_setting('seed.anchor')::date + o)::timestamp + make_interval(hours => h)) AT TIME ZONE 'Asia/Riyadh' $f$;
CREATE OR REPLACE FUNCTION pg_temp.seed_int(lo int, hi int) RETURNS int LANGUAGE sql VOLATILE AS $f$ SELECT lo + floor(random() * (hi - lo + 1))::int $f$;
CREATE OR REPLACE FUNCTION pg_temp.seed_amount(lo numeric, hi numeric, step numeric DEFAULT 1000) RETURNS numeric LANGUAGE sql VOLATILE AS $f$ SELECT greatest(step, round((lo + random() * (hi - lo)) / step) * step) $f$;
CREATE OR REPLACE FUNCTION pg_temp.seed_chance(p float8) RETURNS boolean LANGUAGE sql VOLATILE AS $f$ SELECT random() < p $f$;
CREATE OR REPLACE FUNCTION pg_temp.seed_pick(a anyarray) RETURNS anyelement LANGUAGE sql VOLATILE AS $f$ SELECT a[array_lower(a, 1) + floor(random() * cardinality(a))::int] $f$;
CREATE OR REPLACE FUNCTION pg_temp.seed_pool(k text) RETURNS jsonb LANGUAGE sql VOLATILE SECURITY DEFINER AS $f$
  SELECT jsonb_build_object('ar', ar, 'en', en) FROM pg_temp.seed_pool WHERE kind = k ORDER BY ar, en OFFSET floor(random() * (SELECT count(*) FROM pg_temp.seed_pool WHERE kind = k))::int LIMIT 1 $f$;
CREATE OR REPLACE FUNCTION pg_temp.seed_phone(i int) RETURNS text LANGUAGE sql IMMUTABLE AS $f$
  SELECT CASE WHEN m < 1000 THEN '447700900' || lpad(m::text, 3, '0')
    ELSE '1' || (ARRAY[${AREAS}])[((m - 1000) / 100) + 1]::text || '5550' || lpad((100 + (m - 1000) % 100)::text, 3, '0') END
  FROM (SELECT ((i % 5000) + 5000) % 5000 AS m) s $f$;
CREATE OR REPLACE FUNCTION pg_temp.seed_person(i int) RETURNS jsonb LANGUAGE plpgsql VOLATILE AS $f$
DECLARE female boolean := random() < 0.35; f jsonb; p jsonb; fam jsonb; k int;
BEGIN
  f := pg_temp.seed_pool(CASE WHEN female THEN 'female' ELSE 'male' END); fam := pg_temp.seed_pool('family');
  -- A father's name is never the person's own first name («محمد محمد …» reads as a mistake).
  p := pg_temp.seed_pool('male');
  FOR k IN 1..60 LOOP EXIT WHEN (p->>'ar') <> (f->>'ar'); p := pg_temp.seed_pool('male'); END LOOP;
  RETURN jsonb_build_object('name_ar', (f->>'ar') || ' ' || (p->>'ar') || ' ' || (fam->>'ar'), 'name_en', (f->>'en') || ' ' || (p->>'en') || ' ' || (fam->>'en'),
    'first_ar', f->>'ar', 'first_en', f->>'en', 'family_ar', fam->>'ar', 'family_en', fam->>'en', 'female', female, 'phone', pg_temp.seed_phone(i),
    'email', lower((f->>'en') || '.' || (fam->>'en')) || '.' || i || '.' || current_setting('seed.tag') || '@example.com');
END $f$;
CREATE OR REPLACE FUNCTION pg_temp.seed_company(i int) RETURNS jsonb LANGUAGE plpgsql VOLATILE AS $f$
DECLARE w jsonb := pg_temp.seed_pool('company_word'); k jsonb := pg_temp.seed_pool('company_kind');
BEGIN
  RETURN jsonb_build_object('name_ar', 'شركة ' || (w->>'ar') || ' ' || (k->>'ar'), 'name_en', (w->>'en') || ' ' || (k->>'en') || ' Co.',
    'phone', pg_temp.seed_phone(i), 'email', 'info.' || lower(w->>'en') || '.' || i || '.' || current_setting('seed.tag') || '@example.com',
    'trade_ar', k->>'ar', 'trade_en', k->>'en');
END $f$;
CREATE OR REPLACE FUNCTION pg_temp.seed_national_id(citizen boolean DEFAULT true) RETURNS text LANGUAGE sql VOLATILE AS $f$
  -- Ten digits starting 1 or 2 whose check digit is always wrong (the Luhn-style sum ends in 1,
  -- never 0), so a fake id can never be a real person's national id or iqama number.
  WITH b AS (SELECT (CASE WHEN citizen THEN '1' ELSE '2' END) || lpad(floor(random() * 100000000)::bigint::text, 8, '0') AS d),
  s AS (SELECT d, (SELECT sum(CASE WHEN i % 2 = 1 THEN (x * 2) / 10 + (x * 2) % 10 ELSE x END)
                    FROM (SELECT i, substr(d, i, 1)::int AS x FROM generate_series(1, 9) i) t) AS p FROM b)
  SELECT d || (((10 - p % 10) % 10 + 1) % 10)::text FROM s $f$;
CREATE OR REPLACE FUNCTION pg_temp.seed_note_ar(t text DEFAULT NULL) RETURNS text LANGUAGE sql STABLE AS $f$ SELECT coalesce(t || ' ', '') || '(بيانات تجريبية ' || current_setting('seed.tag') || ')' $f$;
CREATE OR REPLACE FUNCTION pg_temp.seed_note_en(t text DEFAULT NULL) RETURNS text LANGUAGE sql STABLE AS $f$ SELECT coalesce(t || ' ', '') || '(test data ' || current_setting('seed.tag') || ')' $f$;
CREATE OR REPLACE FUNCTION pg_temp.seed_workspace(k text) RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER AS $f$ SELECT id FROM public.app_workspaces WHERE kind = k ORDER BY created_at LIMIT 1 $f$;
CREATE OR REPLACE FUNCTION pg_temp.seed_members(k text) RETURNS uuid[] LANGUAGE sql STABLE SECURITY DEFINER AS $f$
  SELECT coalesce(nullif(array_agg(DISTINCT m.user_id ORDER BY m.user_id), '{}'),
    ARRAY(SELECT id FROM public.users WHERE name_en = 'Review · System owner' AND is_active))
  FROM public.app_workspace_members m JOIN public.app_workspaces w ON w.id = m.workspace_id
  JOIN public.users u ON u.id = m.user_id AND u.is_active AND u.name_en LIKE 'Review · %' WHERE w.kind = k $f$;
CREATE OR REPLACE FUNCTION pg_temp.seed_member(k text) RETURNS uuid LANGUAGE sql VOLATILE AS $f$ SELECT pg_temp.seed_pick(pg_temp.seed_members(k)) $f$;
CREATE OR REPLACE FUNCTION pg_temp.seed_user(n text) RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER AS $f$ SELECT id FROM public.users WHERE name_en = n AND is_active $f$;`;
}

/**
 * Wraps one module part. `dryRun` aborts at the end with the part's own summary in the error
 * text, so a connector shows what would be written while nothing is kept.
 */
export function part({ slug, actorName, label, body, summary, dryRun, asService = false, tag, anchor, seed }) {
  const report = summary ?? "SELECT 'done'";
  const finish = dryRun
    ? `DO $seed_dry$ BEGIN RAISE EXCEPTION 'seed-test DRY RUN OK [%]: %', ${text(label)}, (${report})::text; END $seed_dry$;
ROLLBACK;`
    : `SELECT set_config('seed.report', (${report})::text, false);
COMMIT;
SELECT ${text(label)} AS part, current_setting('seed.report') AS result;`;
  return `-- seed-test part: ${label}
BEGIN;
${guard(slug)}
${prelude({ tag, anchor, seed })}
${asService ? '' : actAs(actorName)}
${body}
RESET ROLE;
${finish}
`;
}

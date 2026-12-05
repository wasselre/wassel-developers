#!/usr/bin/env node
/**
 * RETIRED: OLD, Control's hosted project, is deleted, so there is nothing to copy back to. Run from the shell it refuses
 * (exit 2) and connects to nothing; the code and its tests stay as the record of how the way back worked.
 *
 * Copies Control's data between its two homes while Control moves from hosted Supabase (OLD) to its own
 * Supabase stack in Dammam (NEW). Both are the same project: fleet.identity holds CONTROL_REF on each.
 *
 *   node scripts/fleet/control-copy.mjs back [--apply --confirm-old <Control's ref>]
 *
 * back (NEW → OLD), the way back after Switch 1a: every public table but BACK_SKIP, in foreign-key order, the
 * sign-ins (auth.users, auth.identities, auth.mfa_factors) and the files in hq-dev and hq-applications. OLD has
 * been locked since the switch (no operators, no timers, no callers), so a difference is work done on NEW:
 *  - a row missing on OLD is inserted;
 *  - a row on both with other contents is updated when NEW's copy is newer by version or updated_at
 *    (newerRule), and also when both stamps are equal (a write on NEW that bumped neither: board positions,
 *    ticket order); an OLD copy that is newer is left and reported (oldNewer: exit 3);
 *  - tables with no stamp: the CARRY rules bring what must not be lost one way (a key revoked on NEW stays
 *    revoked, an alert closed on NEW is closed, an operator's state on NEW replaces OLD's locked one); any other
 *    difference in a table with no stamp, or outside a CARRY table's carried columns, is left and reported
 *    (stamplessDiffer: exit 3), never written over blindly;
 *  - rows deleted on NEW: in the MIRROR_DELETES tables (permissions, and the rows HQ rewrites per station,
 *    process, goal or flow) an OLD row gone on NEW is deleted when its parent is still on NEW, so removed access
 *    does not come back; when the parent is gone too it is kept and reported (deletedOnNewKept: exit 3). Rows
 *    only on OLD in other tables are kept and counted (onlyOnOld);
 *  - every unique index besides the primary key is checked against OLD as it will be after the copy. A NEW
 *    row whose values an OLD row holds under another key clashes. When that OLD row is gone on NEW (deleted
 *    there) and its table is rewritten in full by HQ (REPLACE_ON_CLASH), it is replaced: deleted on OLD before
 *    the NEW row goes in. A value moving between rows OLD has is written in order (a rename chain); a swap, and
 *    any other clash, blocks --apply before anything is written; the dry run lists it.
 * Writing needs --apply --confirm-old with Control's ref typed again.
 *
 * forward (OLD → NEW, hourly) was dropped at Switch 1a: the callers were repointed and catch-up.sh ran once.
 *
 * It prints its plan as JSON and changes nothing without --apply. Before any data is read, both databases must
 * prove they are Control (fleet.identity) and two different databases. The rows go in one transaction on OLD; a
 * failure rolls it back. Files go first (S3 protocol), so a row never arrives before its file; a file copied by a
 * run that then fails stays, and is not copied again. The summary holds counts only: never row contents, keys or
 * connection strings.
 *
 * Environment (filled from Secret Manager by the caller; values are never printed):
 *   CONTROL_OLD_DB_URL, CONTROL_NEW_DB_URL          Postgres connection strings (direct or session pooler)
 *   CONTROL_OLD_S3_ENDPOINT, CONTROL_OLD_S3_REGION, CONTROL_OLD_S3_KEY_ID, CONTROL_OLD_S3_SECRET
 *   CONTROL_NEW_S3_ENDPOINT, CONTROL_NEW_S3_REGION, CONTROL_NEW_S3_KEY_ID, CONTROL_NEW_S3_SECRET
 *                                                   the stacks' S3 storage addresses (…/storage/v1/s3) and
 *                                                   keys; needed with --apply only
 *
 * It runs ONCE, while OLD is still in the switch lockout (no active operator, no fleet.copied_back): its deletes and the
 * operator carry treat every difference as work done on NEW. A successful --apply creates fleet.copied_back on OLD, so
 * a second or late run (after OLD is live again) is refused.
 *
 * Exit codes: 0 done, 1 failed (database writes rolled back), 2 refused (usage, identity, schema, a blocked clash, OLD
 * not in the lockout), 3 attention (read the summary): notLocked, oldNewer, stamplessDiffer, blockedClashes (dry run)
 * or deletedOnNewKept.
 */
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { checkIdentity, IDENTITY_EXISTS_SQL, IDENTITY_SQL } from './lib/directDb.mjs';
import { sha256, signAwsRequest } from './lib/outsideBackup.mjs';

/** Control's project ref (wd-control). scripts/jobs/review-binding.json names the same one; a test keeps them equal. */
export const CONTROL_REF = 'kaosxpbflwxggptcfwyr';

/**
 * Public tables the way back leaves alone, and why. Everything else in public is copied.
 * control_settings holds each stack's own switches and timers (the monitor schedule, the line-service
 * timers, the website intake secret's hash, backups on or off): they describe the database they sit in,
 * not work done in HQ, and OLD must keep its own when it takes over again.
 */
export const BACK_SKIP = Object.freeze({
  control_settings: "each stack's own switches and timers; OLD keeps its own",
});

/**
 * Public tables with no version or updated_at whose changes on NEW must reach OLD anyway, column by column and one
 * way only. `set` maps a column to its new value (copy_dst: OLD's row, copy_src: NEW's); `where` limits the rows.
 */
export const CARRY = Object.freeze({
  hq_dev_tokens: {
    why: 'a key revoked or shortened on NEW stays so on OLD',
    set: {
      revoked_at: 'coalesce(copy_dst."revoked_at", copy_src."revoked_at")',
      expires_at: 'least(copy_dst."expires_at", copy_src."expires_at")',
      last_used_at: 'greatest(copy_dst."last_used_at", copy_src."last_used_at")',
    },
  },
  fleet_alerts: {
    why: 'an alert closed on NEW is closed on OLD; its last notice is the later one',
    set: {
      state: `CASE WHEN copy_dst."state" = 'open' AND copy_src."state" <> 'open' THEN copy_src."state" ELSE copy_dst."state" END`,
      closed_at: `CASE WHEN copy_dst."state" = 'open' AND copy_src."state" <> 'open' THEN copy_src."closed_at" ELSE copy_dst."closed_at" END`,
      last_sent_at: 'greatest(copy_dst."last_sent_at", copy_src."last_sent_at")',
    },
  },
  fleet_operators: {
    // OLD's operators were switched off at the lockout (N1a); NEW holds the real state, including anyone switched off since.
    why: "an operator's state on NEW (switched on or off, email, name, phone) replaces OLD's locked one",
    set: { active: 'copy_src."active"', email: 'copy_src."email"', full_name: 'copy_src."full_name"', phone: 'copy_src."phone"' },
  },
});

/**
 * Public tables where a row deleted on NEW must also go on OLD: a removed permission must not come back, and a station's,
 * process's, goal's or flow's rows are rewritten in full by HQ. An OLD row gone on NEW is deleted when its parent (the
 * column named) still exists on NEW in `parentTable`; when the parent is gone too, the row is kept and counted in attention.
 */
export const MIRROR_DELETES = Object.freeze({
  fleet_operator_permissions: { parent: 'user_id', parentTable: 'fleet_operators', parentKey: 'user_id' },
  hq_dev_edges: { parent: 'process_id', parentTable: 'hq_dev_processes', parentKey: 'id' },
  hq_dev_flow_questions: { parent: 'flow_id', parentTable: 'hq_dev_flows', parentKey: 'id' },
  hq_dev_flow_station_steps: { parent: 'station_id', parentTable: 'hq_dev_flow_stations', parentKey: 'id' },
  hq_dev_goal_links: { parent: 'goal_id', parentTable: 'hq_dev_goals', parentKey: 'id' },
  hq_dev_process_links: { parent: 'from_process', parentTable: 'hq_dev_processes', parentKey: 'id' },
  hq_dev_goal_people: { parent: 'goal_id', parentTable: 'hq_dev_goals', parentKey: 'id' },
  hq_dev_flow_processes: { parent: 'flow_id', parentTable: 'hq_dev_flows', parentKey: 'id' },
  hq_dev_ticket_stations: { parent: 'ticket_id', parentTable: 'hq_dev_tickets', parentKey: 'id' },
  hq_dev_flow_fields: { parent: 'station_id', parentTable: 'hq_dev_flow_stations', parentKey: 'id' },
  hq_dev_flow_states: { parent: 'record_id', parentTable: 'hq_dev_flow_records', parentKey: 'id' },
  hq_dev_step_screens: { parent: 'step_id', parentTable: 'hq_dev_steps', parentKey: 'id' },
});

/**
 * The copy-back runs once, while OLD is still in the switch lockout (N1a): no operator active there, and no earlier
 * copy-back. Its deletes and the operator carry treat every difference as work done on NEW, which is true only then.
 * A successful --apply leaves this marker table on OLD, so a second or late run is refused.
 */
export const COPIED_BACK_MARKER = 'fleet.copied_back';
export const LOCKOUT_SQL = `SELECT (SELECT count(*) FROM public.fleet_operators WHERE active)::int AS active_operators,
  to_regclass('${COPIED_BACK_MARKER}') IS NOT NULL AS copied_back`;

/**
 * Public tables HQ rewrites in full on a save (it deletes a parent's rows and inserts them again with new ids), so a
 * row deleted on NEW whose natural key a new row now holds is replaced on OLD. No other table refers to them.
 */
export const REPLACE_ON_CLASH = Object.freeze(['hq_dev_edges', 'hq_dev_flow_questions', 'hq_dev_flow_station_steps', 'hq_dev_goal_links', 'hq_dev_process_links']);

/** Sign-ins copied back, users first (the other two point at auth.users). */
export const AUTH_TABLES = ['users', 'identities', 'mfa_factors'];
export const BACK_BUCKETS = ['hq-dev', 'hq-applications'];

export const DB_ENV = ['CONTROL_OLD_DB_URL', 'CONTROL_NEW_DB_URL'];
export const S3_ENV = ['OLD', 'NEW'].flatMap((side) => ['ENDPOINT', 'REGION', 'KEY_ID', 'SECRET'].map((part) => `CONTROL_${side}_S3_${part}`));

const USAGE = `Usage:
  node scripts/fleet/control-copy.mjs back [--apply --confirm-old <Control's ref>]`;
const FORWARD_DROPPED = 'forward was dropped at Switch 1a: the callers were repointed to the new Control and catch-up.sh ran once. Only back is supported.';

/** A refusal: nothing was written, and the caller must change something first (exit 2). */
export class Refusal extends Error {}

export const ident = (name) => `"${String(name).replaceAll('"', '""')}"`;
export const qualified = (schema, table) => `${ident(schema)}.${ident(table)}`;
const literal = (text) => `'${String(text).replaceAll("'", "''")}'`;
const parsed = (value) => (typeof value === 'string' ? JSON.parse(value) : value);
const rowsOf = async (db, text, params) => (await db.query(text, params)).rows;
const chunked = (items, size) => Array.from({ length: Math.ceil(items.length / size) }, (_, i) => items.slice(i * size, (i + 1) * size));

// ---- Pure parts: the newer rule, the plan, the order and the SQL.

const INTEGER = new Set(['smallint', 'integer', 'bigint']);
const TIME = new Set(['timestamp with time zone', 'timestamp without time zone']);

/**
 * When a row on both sides may be overwritten (back only): by `version` when both tables have an integer
 * one, else by `updated_at`; otherwise never. The stamps are integer strings (a version, or microseconds
 * since 1970), so the comparison is exact. A missing stamp is never newer.
 */
export function newerRule(source, target) {
  const has = (table, name, types) => table.columns.some((column) => column.name === name && types.has(column.type));
  if (has(source, 'version', INTEGER) && has(target, 'version', INTEGER)) return 'version';
  if (has(source, 'updated_at', TIME) && has(target, 'updated_at', TIME)) return 'updated_at';
  return null;
}

export function isNewer(sourceStamp, targetStamp) {
  if (sourceStamp == null || targetStamp == null) return false;
  return BigInt(sourceStamp) > BigInt(targetStamp);
}

/**
 * Compares one table's rows ({ key, hash, stamp, carried_hash?, rest_hash? }) on both sides (source NEW, target OLD).
 * Missing on the target: insert. On both with other contents:
 *  - with a stamp rule: update when the source is newer or both stamps are equal (a write that bumped neither);
 *    the target newer is `oldNewer`, left alone;
 *  - without one, in a CARRY table (`carry: true`): `carry` when the carried columns differ, and `stamplessDiffer`
 *    when other columns differ; in any other table: `stamplessDiffer`, left alone.
 * `onlyOnTarget`: keys the source no longer has (deleted on NEW).
 */
export function planRows(sourceRows, targetRows, { rule = null, carry = false } = {}) {
  const target = new Map(targetRows.map((row) => [row.key, row]));
  const plan = { insert: [], update: [], carry: [], why: { newer: 0, unstamped: 0 }, oldNewer: 0, stamplessDiffer: 0, same: 0, onlyOnTarget: [] };
  const sourceKeys = new Set();
  for (const row of sourceRows) {
    sourceKeys.add(row.key);
    const there = target.get(row.key);
    if (!there) plan.insert.push(row.key);
    else if (row.hash === there.hash) plan.same += 1;
    else if (!rule) {
      // A CARRY table: carried when the carried columns differ; any other column that differs still needs a look.
      if (carry) {
        if (row.carried_hash !== there.carried_hash) plan.carry.push(row.key);
        if (row.rest_hash !== there.rest_hash) plan.stamplessDiffer += 1;
      } else plan.stamplessDiffer += 1;
    }
    else if (isNewer(row.stamp, there.stamp)) { plan.update.push(row.key); plan.why.newer += 1; }
    else if (isNewer(there.stamp, row.stamp)) plan.oldNewer += 1;
    else { plan.update.push(row.key); plan.why.unstamped += 1; }
  }
  plan.onlyOnTarget = targetRows.filter((row) => !sourceKeys.has(row.key)).map((row) => row.key).sort();
  for (const list of [plan.insert, plan.update, plan.carry]) list.sort();
  return plan;
}

/**
 * Which planned rows would break one unique index of the target (other than its primary key), with the target as it
 * will be after the plan: its own rows except the ones the plan rewrites (`planned`) or deletes (`removed`), plus the
 * source's planned rows. Rows are { key, tuple, has_null } (tuplesSql); a tuple with a NULL clashes only under NULLS
 * NOT DISTINCT.
 *  - A planned row whose tuple a target row that stays holds clashes: that row is replaced when it is gone from the
 *    source (`sourceKeys`) and the table is `replaceable`; otherwise the clash is `blocked`.
 *  - A planned row whose tuple a planned target row holds now, and gives up, must wait for it: `moves` lists
 *    { first, then } so the writes can be ordered (a rename chain), or blocked when they form a cycle (a swap).
 */
export function planClashes({ targetTuples, sourceTuples, planned, sourceKeys, removed = new Set(), replaceable = false, nullsNotDistinct = false }) {
  const counts = (row) => nullsNotDistinct || !row.has_null;
  const holders = new Map();
  const movingFrom = new Map();
  for (const row of targetTuples) {
    if (removed.has(row.key) || !counts(row)) continue;
    (planned.has(row.key) ? movingFrom : holders).set(row.tuple, row.key);
  }
  const newTupleOf = new Map(sourceTuples.filter((row) => planned.has(row.key) && counts(row)).map((row) => [row.key, row.tuple]));
  const replace = new Set();
  const moves = [];
  let blocked = 0;
  for (const [key, tuple] of newTupleOf) {
    const holder = holders.get(tuple);
    if (holder !== undefined && holder !== key) {
      if (replaceable && !sourceKeys.has(holder)) replace.add(holder);
      else blocked += 1;
      continue;
    }
    const mover = movingFrom.get(tuple);
    if (mover !== undefined && mover !== key && newTupleOf.get(mover) !== tuple) moves.push({ first: mover, then: key });
  }
  return { replace: [...replace].sort(), blocked, moves };
}

/**
 * Orders one phase's keys (updates, or carries) so every { first, then } move runs first-before-then; keys without a
 * move keep their order. Keys left in a cycle (a swap) cannot be ordered: they are returned as `cycle`.
 */
export function orderMoves(keys, moves) {
  const inPhase = new Set(keys);
  const edges = moves.filter((move) => inPhase.has(move.first) && inPhase.has(move.then));
  if (!edges.length) return { order: null, cycle: [] };
  const waits = new Map(keys.map((key) => [key, 0]));
  const after = new Map(keys.map((key) => [key, []]));
  for (const { first, then } of edges) { waits.set(then, waits.get(then) + 1); after.get(first).push(then); }
  const ready = keys.filter((key) => waits.get(key) === 0);
  const order = [];
  while (ready.length) {
    const key = ready.shift();
    order.push(key);
    for (const next of after.get(key)) { waits.set(next, waits.get(next) - 1); if (waits.get(next) === 0) ready.push(next); }
  }
  return { order, cycle: keys.filter((key) => !order.includes(key)) };
}

/** Storage objects ({ name, … }) on the source, kept by `keep`, that the target does not have. */
export function planObjects(sourceObjects, targetObjects, keep = () => true) {
  const there = new Set(targetObjects.map((object) => object.name));
  return sourceObjects.filter((object) => keep(object) && !there.has(object.name));
}

/**
 * Tables in foreign-key order, parents first; ties by name. A table's references to itself are left out
 * (its rows go in together). Tables that reference each other in a cycle cannot all come after their
 * parents: such a group goes in name order, and every reference that then points forward is listed in
 * `cycles`. The way back runs with triggers off (session_replication_role = replica), which also skips
 * foreign-key checks, so a cycle cannot fail the copy; the list says where order alone did not hold.
 */
export function topoOrder(tables, edges) {
  const names = [...new Set(tables)].sort();
  const known = new Set(names);
  const parents = new Map(names.map((name) => [name, new Set()]));
  const constraintOf = new Map();
  for (const { child, parent, name } of edges) {
    if (!known.has(child) || !known.has(parent) || child === parent) continue;
    parents.get(child).add(parent);
    if (!constraintOf.has(`${child}\0${parent}`)) constraintOf.set(`${child}\0${parent}`, name ?? null);
  }
  // Strongly connected components (Tarjan), visiting names and parents in name order.
  let index = 0;
  const indexOf = new Map(), low = new Map(), stack = [], onStack = new Set(), groupOf = new Map(), groups = [];
  const visit = (name) => {
    indexOf.set(name, index); low.set(name, index); index += 1;
    stack.push(name); onStack.add(name);
    for (const parent of [...parents.get(name)].sort()) {
      if (!indexOf.has(parent)) { visit(parent); low.set(name, Math.min(low.get(name), low.get(parent))); }
      else if (onStack.has(parent)) low.set(name, Math.min(low.get(name), indexOf.get(parent)));
    }
    if (low.get(name) === indexOf.get(name)) {
      const group = [];
      let member;
      do { member = stack.pop(); onStack.delete(member); group.push(member); groupOf.set(member, groups.length); } while (member !== name);
      groups.push(group.sort());
    }
  };
  for (const name of names) if (!indexOf.has(name)) visit(name);
  // The groups in order: a group is ready once every group it references is placed; ties by first name.
  const order = [], cycles = [], placed = new Set();
  const needs = groups.map((group) => new Set(group.flatMap((name) => [...parents.get(name)].map((p) => groupOf.get(p)))));
  groups.forEach((group, i) => needs[i].delete(i));
  while (placed.size < groups.length) {
    const ready = groups.map((group, i) => i).filter((i) => !placed.has(i) && [...needs[i]].every((n) => placed.has(n)))
      .sort((a, b) => (groups[a][0] < groups[b][0] ? -1 : 1));
    const next = ready[0];
    placed.add(next);
    const group = groups[next];
    order.push(...group);
    if (group.length > 1) {
      for (const child of group) {
        for (const parent of [...parents.get(child)].sort()) {
          if (group.includes(parent) && group.indexOf(parent) > group.indexOf(child)) {
            cycles.push({ table: child, before: parent, constraint: constraintOf.get(`${child}\0${parent}`) });
          }
        }
      }
    }
  }
  return { order, cycles };
}

/**
 * How one table is copied, from both sides' catalogue entries: the key, the columns written (stored
 * columns both sides have; generated ones are computed by the target), the columns an update may set
 * (no key, no GENERATED ALWAYS identity), the newer rule and the sequences behind its columns. `drift`
 * when the target cannot take the source's rows as they are: a lost column would drop data.
 */
export function tableShape(source, target) {
  const label = `${source.schema}.${source.name}`;
  if (!target) return { label, drift: `${label} is missing on the target` };
  if (!source.key.length) return { label, skip: 'no primary key' };
  if (source.key.join(',') !== target.key.join(',')) return { label, drift: `${label} has another primary key on the target` };
  const stored = (table) => table.columns.filter((column) => !column.generated).map((column) => column.name);
  const targetAll = new Set(target.columns.map((column) => column.name));
  const lost = stored(source).filter((name) => !targetAll.has(name));
  if (lost.length) return { label, drift: `${label}: ${lost.join(', ')} not on the target` };
  const sourceStored = new Set(stored(source));
  const columns = stored(target).filter((name) => sourceStored.has(name));
  const targetColumn = (name) => target.columns.find((column) => column.name === name);
  const updatable = columns.filter((name) => !target.key.includes(name) && targetColumn(name).identity !== 'a');
  const sequences = target.columns.filter((column) => column.sequence && INTEGER.has(column.type)).map((column) => ({
    schema: target.schema, table: target.name, column: column.name, sequence: column.sequence,
    sourceSequence: source.columns.find((other) => other.name === column.name)?.sequence ?? null,
  }));
  return { label, schema: target.schema, table: target.name, key: target.key, columns, updatable, rule: newerRule(source, target), sequences };
}

const stampSql = (rule) => (rule === 'version' ? 'copy_row."version"::text'
  : rule === 'updated_at' ? '(extract(epoch FROM copy_row."updated_at") * 1000000)::bigint::text' : 'NULL::text');

/**
 * One table's key, content hash and newer stamp per row (plus `extra` columns as text). Read on both sides. With
 * `carried` columns (a CARRY table) also a hash of those columns and one of all the others, so a change outside the
 * carried columns is not hidden behind a carry.
 */
export function keysSql({ schema, table, key, rule = null, extra = [], carried = [] }) {
  const keyJson = `jsonb_build_object(${key.map((name) => `${literal(name)}, copy_row.${ident(name)}`).join(', ')})::text`;
  const carriedSql = carried.length
    ? `, md5(jsonb_build_object(${carried.map((name) => `${literal(name)}, copy_row.${ident(name)}`).join(', ')})::text) AS carried_hash`
      + `, md5((to_jsonb(copy_row.*) - ARRAY[${carried.map(literal).join(', ')}]::text[])::text) AS rest_hash`
    : '';
  return `SELECT ${keyJson} AS key, md5(to_jsonb(copy_row.*)::text) AS hash, ${stampSql(rule)} AS stamp${carriedSql}${
    extra.map((name) => `, copy_row.${ident(name)}::text AS ${ident(name)}`).join('')}
FROM ${qualified(schema, table)} AS copy_row`;
}

/** The columns a table's CARRY rule sets that the copy may write (both sides have them, not a key). */
export function carriedColumns({ schema, table, updatable = [] }) {
  const rule = schema === 'public' ? CARRY[table] : undefined;
  return rule ? Object.keys(rule.set).filter((column) => updatable.includes(column)) : [];
}

/** Whole rows, as JSON text, for a list of keys ($1: a JSON array of key objects). Read on the source. */
export function rowsSql({ schema, table, key }) {
  const name = qualified(schema, table);
  return `SELECT to_jsonb(copy_row.*)::text AS row FROM ${name} AS copy_row
WHERE (${key.map((column) => `copy_row.${ident(column)}`).join(', ')}) IN (
  SELECT ${key.map((column) => `wanted.${ident(column)}`).join(', ')} FROM jsonb_populate_recordset(NULL::${name}, $1::text::jsonb) AS wanted)`;
}

/**
 * Inserts the rows in $1 (a JSON array of source rows) that the target lacks: an anti-join on the key,
 * and ON CONFLICT DO NOTHING for a row that arrived meanwhile. OVERRIDING SYSTEM VALUE keeps identity
 * values (such as an application's number) as they are on the source.
 */
export function insertMissingSql({ schema, table, columns, key }) {
  const name = qualified(schema, table);
  return `INSERT INTO ${name} (${columns.map(ident).join(', ')}) OVERRIDING SYSTEM VALUE
SELECT ${columns.map((column) => `copy_src.${ident(column)}`).join(', ')}
FROM jsonb_populate_recordset(NULL::${name}, $1::text::jsonb) AS copy_src
WHERE NOT EXISTS (SELECT 1 FROM ${name} AS copy_have WHERE ${key.map((column) => `copy_have.${ident(column)} = copy_src.${ident(column)}`).join(' AND ')})
ON CONFLICT (${key.map(ident).join(', ')}) DO NOTHING
RETURNING 1`;
}

const keyMatch = (key) => key.map((column) => `copy_dst.${ident(column)} = copy_src.${ident(column)}`).join(' AND ');

/** Overwrites the target's rows in $1 (the planned updates) with the source's columns; null when none may change. */
export function updateRowsSql({ schema, table, updatable, key }) {
  if (!updatable.length) return null;
  const name = qualified(schema, table);
  return `UPDATE ${name} AS copy_dst SET ${updatable.map((column) => `${ident(column)} = copy_src.${ident(column)}`).join(', ')}
FROM jsonb_populate_recordset(NULL::${name}, $1::text::jsonb) AS copy_src
WHERE ${keyMatch(key)}
RETURNING 1`;
}

/** A table's CARRY rule as an update of the target's rows in $1; null without a rule or a column to set. */
export function carrySql({ schema, table, key, updatable }) {
  const rule = schema === 'public' ? CARRY[table] : undefined;
  const set = rule ? Object.entries(rule.set).filter(([column]) => updatable.includes(column)) : [];
  if (!set.length) return null;
  const name = qualified(schema, table);
  return `UPDATE ${name} AS copy_dst SET ${set.map(([column, value]) => `${ident(column)} = ${value}`).join(', ')}
FROM jsonb_populate_recordset(NULL::${name}, $1::text::jsonb) AS copy_src
WHERE ${keyMatch(key)}${rule.where ? ` AND ${rule.where}` : ''}
RETURNING 1`;
}

/** Deletes the target's rows whose keys are in $1 (a JSON array of key objects): only rows replaced on a clash. */
export function deleteRowsSql({ schema, table, key }) {
  const name = qualified(schema, table);
  return `DELETE FROM ${name} AS copy_dst USING jsonb_populate_recordset(NULL::${name}, $1::text::jsonb) AS copy_src
WHERE ${keyMatch(key)}
RETURNING 1`;
}

/** Every unique index of a schema but the primary keys: its parts (columns or expressions, as SQL), predicate and NULLs rule. */
export const UNIQUE_INDEXES_SQL = `SELECT c.relname AS table, ic.relname AS name,
  (SELECT json_agg(pg_get_indexdef(i.indexrelid, k, true) ORDER BY k) FROM generate_series(1, i.indnkeyatts) AS k) AS parts,
  pg_get_expr(i.indpred, i.indrelid) AS predicate, i.indnullsnotdistinct AS nulls_not_distinct
FROM pg_index i JOIN pg_class c ON c.oid = i.indrelid JOIN pg_namespace n ON n.oid = c.relnamespace JOIN pg_class ic ON ic.oid = i.indexrelid
WHERE n.nspname = $1::text AND i.indisunique AND NOT i.indisprimary AND i.indisvalid
ORDER BY 1, 2`;

/**
 * One unique index's values per row of a table ({ key, tuple, has_null }), read on either side with the target's
 * index definition: only rows its predicate covers. No alias, so the index's own SQL resolves its column names.
 */
export function tuplesSql({ schema, table, key }, { parts, predicate }) {
  const keyJson = `jsonb_build_object(${key.map((name) => `${literal(name)}, ${ident(name)}`).join(', ')})::text`;
  return `SELECT ${keyJson} AS key, jsonb_build_array(${parts.map((part) => `(${part})`).join(', ')})::text AS tuple,
  (${parts.map((part) => `(${part}) IS NULL`).join(' OR ')}) AS has_null
FROM ${qualified(schema, table)}${predicate ? ` WHERE (${predicate})` : ''}`;
}

/** A sequence's last value ($1: its name), or null when it was never used. */
export const LAST_VALUE_SQL = 'SELECT pg_sequence_last_value($1::text::regclass)::text AS last';

/**
 * Moves the target's sequence ($1) to greatest(the source's last value $2, its own last value, the
 * column's highest value), so the next number follows every copied one. Never moves it back. setval is
 * not undone by a rollback; a sequence left ahead only skips numbers.
 */
export function setSequenceSql({ schema, table, column }) {
  return `SELECT setval($1::text::regclass, wanted, true)::text AS value FROM (
  SELECT greatest($2::text::bigint, coalesce(pg_sequence_last_value($1::text::regclass), 0),
    coalesce((SELECT max(${ident(column)}) FROM ${qualified(schema, table)}), 0)) AS wanted) AS copy_seq
WHERE wanted >= 1`;
}

// ---- Catalogue and storage reads.

/** Every table of a schema (not partitions, not an extension's) with its columns, primary key and sequences. */
export const TABLES_SQL = `SELECT c.relname AS name,
  coalesce((SELECT json_agg(json_build_object(
      'name', a.attname, 'type', format_type(a.atttypid, a.atttypmod), 'generated', a.attgenerated <> '',
      'identity', a.attidentity::text,
      'sequence', coalesce(pg_get_serial_sequence(format('%I.%I', n.nspname, c.relname), a.attname),
        substring(pg_get_expr(d.adbin, d.adrelid) FROM '^nextval\\(''(.*)''::regclass\\)$'))) ORDER BY a.attnum)
    FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
    WHERE a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped), '[]'::json) AS columns,
  coalesce((SELECT json_agg(a.attname ORDER BY k.ord)
    FROM pg_index i CROSS JOIN LATERAL unnest(i.indkey::int2[]) WITH ORDINALITY AS k(attnum, ord)
    JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = k.attnum
    WHERE i.indrelid = c.oid AND i.indisprimary), '[]'::json) AS key
FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = $1::text AND c.relkind IN ('r', 'p') AND NOT c.relispartition
  AND NOT EXISTS (SELECT 1 FROM pg_depend e WHERE e.deptype = 'e' AND e.classid = 'pg_class'::regclass AND e.objid = c.oid)
ORDER BY c.relname`;

export const FOREIGN_KEYS_SQL = `SELECT cl.relname AS child, pl.relname AS parent, con.conname AS name
FROM pg_constraint con
JOIN pg_class cl ON cl.oid = con.conrelid JOIN pg_namespace cn ON cn.oid = cl.relnamespace
JOIN pg_class pl ON pl.oid = con.confrelid JOIN pg_namespace pn ON pn.oid = pl.relnamespace
WHERE con.contype = 'f' AND cn.nspname = $1::text AND pn.nspname = $1::text
ORDER BY 1, 2, 3`;

export const OBJECTS_SQL = `SELECT name, metadata->>'mimetype' AS mimetype, metadata->>'cacheControl' AS cache_control,
  coalesce(metadata->>'size', '0') AS size
FROM storage.objects WHERE bucket_id = $1::text ORDER BY name`;

const OBJECT_THERE_SQL = 'SELECT 1 AS there FROM storage.objects WHERE bucket_id = $1::text AND name = $2::text';

export async function readTables(db, schema) {
  const rows = await rowsOf(db, TABLES_SQL, [schema]);
  return new Map(rows.map((row) => [row.name, { schema, name: row.name, columns: parsed(row.columns), key: parsed(row.key) }]));
}

const readObjects = (db, bucket) => rowsOf(db, OBJECTS_SQL, [bucket]);

// ---- Proving the two databases before anything is read.

async function readIdentity(db) {
  if (!(await rowsOf(db, IDENTITY_EXISTS_SQL))[0]?.bound) return [];
  return parsed((await rowsOf(db, IDENTITY_SQL))[0]?.refs ?? []);
}

/**
 * What tells two databases apart: the cluster's system identifier where this role may read it, and the
 * server's start time with the database name either way.
 */
export async function readSystemId(db) {
  let system = null;
  try { system = (await rowsOf(db, 'SELECT system_identifier::text AS id FROM pg_control_system()'))[0]?.id ?? null; } catch { /* Not for this role. */ }
  const started = (await rowsOf(db, "SELECT extract(epoch FROM pg_postmaster_start_time())::text || ' ' || current_database() AS id"))[0]?.id ?? null;
  return { system, started };
}

export function sameDatabase(a, b) {
  if (a?.system && b?.system) return a.system === b.system;
  return Boolean(a?.started) && a.started === b?.started;
}

async function proveControl({ oldDb, newDb, ref, systemIdOf }) {
  for (const [side, db] of [['OLD', oldDb], ['NEW', newDb]]) {
    try { checkIdentity(await readIdentity(db), ref); } catch (error) { throw new Refusal(`${side}: ${error.message}`); }
  }
  if (sameDatabase(await systemIdOf(oldDb), await systemIdOf(newDb))) {
    throw new Refusal('OLD and NEW are the same database (same system identifier): refusing to copy it onto itself.');
  }
}

// ---- Plans.

async function tablePlan({ source, target, shape }) {
  const carried = shape.rule ? [] : carriedColumns(shape);
  const mirror = shape.schema === 'public' ? MIRROR_DELETES[shape.table] : undefined;
  const sourceRows = await rowsOf(source, keysSql({ ...shape, carried }));
  const targetRows = await rowsOf(target, keysSql({ ...shape, carried, extra: mirror ? [mirror.parent] : [] }));
  const plan = planRows(sourceRows, targetRows, { rule: shape.rule, carry: carried.length > 0 });
  // Rows deleted on NEW whose parent NEW still has: deleted on OLD too. The rest stay, and count in attention.
  let mirrorDelete = [];
  let mirrorKept = 0;
  if (mirror && plan.onlyOnTarget.length) {
    // A parent table NEW cannot read counts as empty: nothing is deleted, and the rows are kept (attention).
    const parentRows = await tryRows(source, `SELECT ${ident(mirror.parentKey)}::text AS id FROM ${qualified('public', mirror.parentTable)}`);
    const parents = new Set((parentRows ?? []).map((row) => row.id));
    const parentOf = new Map(targetRows.map((row) => [row.key, row[mirror.parent]]));
    mirrorDelete = plan.onlyOnTarget.filter((key) => parents.has(parentOf.get(key)));
  }
  return { sourceKeys: new Set(sourceRows.map((row) => row.key)), ...plan, mirrorDelete, mirrors: Boolean(mirror) };
}

/** Runs a read that may fail (an index part the other side cannot compute) inside a savepoint; null on failure. */
async function tryRows(db, text, params) {
  await db.query('SAVEPOINT copy_try');
  try {
    const rows = await rowsOf(db, text, params);
    await db.query('RELEASE SAVEPOINT copy_try');
    return rows;
  } catch {
    await db.query('ROLLBACK TO SAVEPOINT copy_try');
    return null;
  }
}

/**
 * The unique-index clashes of one table's plan (planClashes, per index of the target). An index that cannot be read
 * on the source (`unchecked`) blocks every planned row of the table.
 */
async function readClashes({ source, target, shape, plan, indexes }) {
  const planned = new Set([...plan.insert, ...plan.update, ...plan.carry]);
  const removed = new Set(plan.mirrorDelete);
  const replaceable = shape.schema === 'public' && REPLACE_ON_CLASH.includes(shape.table);
  const clashes = [];
  const replace = new Set();
  const moves = [];
  if (!planned.size) return { clashes, replace: [], updateOrder: null, carryOrder: null };
  for (const index of indexes) {
    const sql = tuplesSql(shape, index);
    const targetTuples = await tryRows(target, sql);
    const sourceTuples = await tryRows(source, sql);
    if (!targetTuples || !sourceTuples) { clashes.push({ index: index.name, replace: 0, blocked: planned.size, unchecked: true }); continue; }
    const found = planClashes({ targetTuples, sourceTuples, planned, sourceKeys: plan.sourceKeys, removed, replaceable, nullsNotDistinct: index.nulls_not_distinct === true });
    for (const key of found.replace) replace.add(key);
    moves.push(...found.moves);
    if (found.replace.length || found.blocked) clashes.push({ index: index.name, replace: found.replace.length, blocked: found.blocked });
  }
  // Writes run deletes, updates, carries, inserts. A row that must wait for a later phase, or a cycle, cannot be ordered.
  const phase = new Map([...plan.update.map((key) => [key, 1]), ...plan.carry.map((key) => [key, 2]), ...plan.insert.map((key) => [key, 3])]);
  const backwards = moves.filter((move) => phase.get(move.first) > phase.get(move.then)).length;
  const updates = orderMoves(plan.update, moves);
  const carries = orderMoves(plan.carry, moves);
  const stuck = backwards + updates.cycle.length + carries.cycle.length;
  if (stuck) clashes.push({ index: '(values moving between rows)', replace: 0, blocked: stuck });
  return {
    clashes, replace: [...replace].sort(),
    updateOrder: updates.cycle.length ? null : updates.order, carryOrder: carries.cycle.length ? null : carries.order,
  };
}

async function readUniqueIndexes(db, schema) {
  const byTable = new Map();
  for (const row of await rowsOf(db, UNIQUE_INDEXES_SQL, [schema])) {
    const list = byTable.get(row.table) ?? [];
    list.push({ name: row.name, parts: parsed(row.parts), predicate: row.predicate, nulls_not_distinct: row.nulls_not_distinct });
    byTable.set(row.table, list);
  }
  return byTable;
}

/** back: NEW → OLD, every public table but BACK_SKIP, the sign-ins and the HQ files; newer rows update. */
export async function planBack({ oldDb, newDb }) {
  const drift = [], skipped = [], shapes = [];
  const newAuth = await readTables(newDb, 'auth');
  const oldAuth = await readTables(oldDb, 'auth');
  for (const name of AUTH_TABLES) {
    const shape = newAuth.has(name) ? tableShape(newAuth.get(name), oldAuth.get(name)) : { drift: `auth.${name} is missing on NEW` };
    if (shape.drift || shape.skip) drift.push(shape.drift ?? `auth.${name}: ${shape.skip}`);
    // Sign-ins follow updated_at only, as the auth service keeps it.
    else {
      const stamped = (table) => table.columns.some((column) => column.name === 'updated_at' && TIME.has(column.type));
      shapes.push({ ...shape, rule: stamped(newAuth.get(name)) && stamped(oldAuth.get(name)) ? 'updated_at' : null, sequences: [] });
    }
  }
  const newTables = await readTables(newDb, 'public');
  const oldTables = await readTables(oldDb, 'public');
  const publicShapes = new Map();
  for (const table of newTables.values()) {
    if (Object.hasOwn(BACK_SKIP, table.name)) { skipped.push({ table: `public.${table.name}`, why: BACK_SKIP[table.name] }); continue; }
    const shape = tableShape(table, oldTables.get(table.name));
    if (shape.skip) skipped.push({ table: shape.label, why: shape.skip });
    else if (shape.drift) drift.push(shape.drift);
    else publicShapes.set(table.name, shape);
  }
  const { order, cycles } = topoOrder([...publicShapes.keys()], await rowsOf(oldDb, FOREIGN_KEYS_SQL, ['public']));
  shapes.push(...order.map((name) => publicShapes.get(name)));
  if (drift.length) return { drift, steps: [], files: [], sequences: [], skipped, cycles };

  const indexes = { public: await readUniqueIndexes(oldDb, 'public'), auth: await readUniqueIndexes(oldDb, 'auth') };
  const steps = [];
  for (const shape of shapes) {
    const plan = await tablePlan({ source: newDb, target: oldDb, shape });
    const { clashes, replace, updateOrder, carryOrder } = await readClashes({ source: newDb, target: oldDb, shape, plan, indexes: indexes[shape.schema].get(shape.table) ?? [] });
    const deleted = new Set([...plan.mirrorDelete, ...replace]);
    // Counted after the clashes: a row this run replaces is not kept.
    const kept = plan.onlyOnTarget.filter((key) => !deleted.has(key)).length;
    steps.push({
      ...shape, insert: plan.insert, update: updateOrder ?? plan.update, carry: carryOrder ?? plan.carry, ordered: Boolean(updateOrder || carryOrder),
      remove: [...deleted].sort(), mirrorDelete: plan.mirrorDelete.length, replace, clashes, why: plan.why,
      oldNewer: plan.oldNewer, stamplessDiffer: plan.stamplessDiffer, mirrorKept: plan.mirrors ? kept : 0, onlyOnOld: kept,
    });
  }
  const files = [];
  for (const bucket of BACK_BUCKETS) files.push({ bucket, objects: planObjects(await readObjects(newDb, bucket), await readObjects(oldDb, bucket)) });
  return { drift, steps, files, sequences: steps.flatMap((step) => step.sequences), skipped, cycles };
}

// ---- Running a plan.

async function begin(db, { write }) {
  await db.query(write ? 'BEGIN' : 'BEGIN ISOLATION LEVEL REPEATABLE READ, READ ONLY');
  // Keys and stamps are read as text: the same zone on both sides keeps them comparable.
  await db.query("SET LOCAL TIME ZONE 'UTC'");
  if (!write) return;
  await db.query("SET LOCAL lock_timeout = '10s'");
  // One copy at a time per database.
  await db.query('SELECT pg_advisory_xact_lock(7302, 20)');
}

/**
 * What the way back needs on OLD, checked inside the open transaction without changing anything: that this role may
 * switch triggers off (session_replication_role, set and undone in a savepoint) and write the sign-in tables. A dry
 * run reports it; --apply refuses before writing when either is missing.
 */
export async function backCapabilities(db) {
  let replica = true;
  await db.query('SAVEPOINT copy_caps');
  try { await db.query("SET LOCAL session_replication_role = 'replica'"); } catch { replica = false; }
  await db.query('ROLLBACK TO SAVEPOINT copy_caps');
  const auth = {};
  for (const name of AUTH_TABLES) {
    const [row] = await rowsOf(db, "SELECT has_table_privilege(current_user, $1::text, 'INSERT') AND has_table_privilege(current_user, $1::text, 'UPDATE') AS ok", [`auth.${name}`]);
    auth[name] = row?.ok === true;
  }
  return { replica, auth, ok: replica && Object.values(auth).every(Boolean) };
}

async function copyRows({ source, target, step, keys, sql, chunk }) {
  let written = 0;
  for (const part of chunked(keys, chunk)) {
    const rows = await rowsOf(source, rowsSql(step), [`[${part.join(',')}]`]);
    if (rows.length) written += (await rowsOf(target, sql, [`[${rows.map((row) => row.row).join(',')}]`])).length;
  }
  return written;
}

/** Bytes of each planned object from the source side to the target side, skipping any that arrived meanwhile. */
async function copyFiles({ files, from, to, targetDb }) {
  for (const entry of files) {
    entry.copied = 0;
    for (const object of entry.objects) {
      if ((await rowsOf(targetDb, OBJECT_THERE_SQL, [entry.bucket, object.name])).length) continue;
      const bytes = await from.download(entry.bucket, object.name);
      await to.upload(entry.bucket, object.name, bytes, { contentType: object.mimetype || 'application/octet-stream', cacheControl: object.cache_control || null });
      entry.copied += 1;
    }
  }
}

/**
 * What needs a person's eyes: rows OLD has newer, unstamped differences left alone, clashes that block --apply, rows
 * deleted on NEW kept on OLD, and OLD no longer in the switch lockout (--apply refuses then).
 */
function attentionOf(steps, lockout) {
  const sum = (pick) => steps.reduce((total, step) => total + pick(step), 0);
  const attention = {
    notLocked: lockout && !lockout.ok ? 1 : 0,
    oldNewer: sum((step) => step.oldNewer), stamplessDiffer: sum((step) => step.stamplessDiffer),
    blockedClashes: sum((step) => step.clashes.reduce((total, clash) => total + clash.blocked, 0)),
    // Rows deleted on NEW in a MIRROR_DELETES table whose parent is gone on NEW too: kept on OLD, so look at them.
    deletedOnNewKept: sum((step) => step.mirrorKept),
  };
  return Object.values(attention).some(Boolean) ? attention : null;
}

/** The plan as it may be printed: counts only. */
function summary(mode, apply, plan) {
  const attention = attentionOf(plan.steps, plan.lockout);
  return {
    mode, apply, result: 'dry-run',
    tables: plan.steps.map((step) => ({
      table: step.label, insert: step.insert.length, update: step.update.length,
      ...(step.update.length ? { updateWhy: step.why } : {}),
      ...(step.rule ? { newerBy: step.rule } : {}),
      ...(step.carry.length ? { carry: step.carry.length } : {}),
      ...(step.mirrorDelete ? { deleteGoneOnNew: step.mirrorDelete } : {}),
      ...(step.replace.length ? { replace: step.replace.length } : {}),
      ...(step.ordered ? { orderedForMovingValues: true } : {}),
      ...(step.clashes.length ? { clashes: step.clashes } : {}),
      ...(step.oldNewer ? { oldNewer: step.oldNewer } : {}),
      ...(step.stamplessDiffer ? { stamplessDiffer: step.stamplessDiffer } : {}),
      ...(step.mirrorKept ? { deletedOnNewKept: step.mirrorKept } : {}),
      ...(step.onlyOnOld ? { onlyOnOld: step.onlyOnOld } : {}),
      ...(step.inserted !== undefined ? { inserted: step.inserted, updated: step.updated, carried: step.carried, deleted: step.deleted } : {}),
    })),
    ...(attention ? { attention } : {}),
    files: plan.files.map((entry) => ({ bucket: entry.bucket, copy: entry.objects.length,
      bytes: entry.objects.reduce((sum, object) => sum + (Number(object.size) || 0), 0), ...(entry.copied !== undefined ? { copied: entry.copied } : {}) })),
    sequences: plan.sequences.map((seq) => ({ column: `${seq.schema}.${seq.table}.${seq.column}`, ...(seq.value !== undefined ? { value: seq.value } : {}) })),
    ...(plan.skipped.length ? { skipped: plan.skipped } : {}),
    ...(plan.cycles.length ? { cycles: plan.cycles } : {}),
    ...(plan.drift.length ? { drift: plan.drift } : {}),
    ...(plan.capabilities ? { capabilities: plan.capabilities } : {}),
    ...(plan.lockout ? { lockout: plan.lockout } : {}),
  };
}

/**
 * Runs the way back. oldDb and newDb answer query(text, params) with { rows } (pg.Client and PGlite both do);
 * storage is { old, new } with download(bucket, name) and upload(bucket, name, bytes, { contentType }),
 * needed with apply. Returns the printable summary; throws Refusal before writing, or Error after a rollback.
 */
export async function copyControl({ mode, apply = false, confirmOld = null, oldDb, newDb, storage = null,
  ref = CONTROL_REF, systemIdOf = readSystemId, chunk = 200 }) {
  if (mode === 'forward') throw new Refusal(FORWARD_DROPPED);
  if (mode !== 'back') throw new Refusal('The mode is back.');
  if (apply && confirmOld !== ref) throw new Refusal(`Writing to OLD needs --apply --confirm-old ${ref}.`);
  if (apply && (!storage?.old || !storage?.new)) throw new Refusal('Writing needs both storage clients.');
  await proveControl({ oldDb, newDb, ref, systemIdOf });

  const [source, target] = [newDb, oldDb];
  await begin(source, { write: false });
  let open = false;
  try {
    await begin(target, { write: apply });
    open = true;
    const plan = await planBack({ oldDb, newDb });
    plan.capabilities = await backCapabilities(target);
    if (apply && !plan.capabilities.ok) throw new Refusal(`OLD does not let this role do the way back: ${JSON.stringify(plan.capabilities)}`);
    const [lockout] = await rowsOf(target, LOCKOUT_SQL);
    plan.lockout = { activeOperators: lockout.active_operators, copiedBackBefore: lockout.copied_back, ok: lockout.active_operators === 0 && !lockout.copied_back };
    if (apply && !plan.lockout.ok) {
      throw new Refusal(`OLD is not in the switch lockout (${lockout.active_operators} active operator(s)${lockout.copied_back ? `, ${COPIED_BACK_MARKER} exists: copied back before` : ''}). `
        + 'The copy-back runs once, while OLD is still locked; after that, changes made on OLD would be undone. Nothing was written.');
    }
    const blocked = plan.steps.filter((step) => step.clashes.some((clash) => clash.blocked));
    if (apply && blocked.length) {
      throw new Refusal(`Unique-index clashes block the way back (nothing written): ${blocked.map((step) => `${step.label} ${step.clashes.filter((c) => c.blocked).map((c) => c.index).join('/')}`).join(', ')}. Run the dry run and resolve them first.`);
    }
    // The way back copies rows as they are: no trigger may rewrite them (updated_at, audit or trace rows), which
    // also skips foreign-key checks, so tables in a cycle copy in any order. Switched only after the checks above.
    if (apply) await target.query("SET LOCAL session_replication_role = 'replica'");
    if (plan.drift.length || !apply) {
      await target.query('ROLLBACK');
      open = false;
      return { ...summary(mode, apply, plan), result: plan.drift.length ? 'refused' : 'dry-run' };
    }
    await copyFiles({ files: plan.files, from: storage.new, to: storage.old, targetDb: target });
    // Per table: rows gone on NEW (and replaced ones) out first, then updates and carried columns (they may free unique
    // values; one row at a time, in order, when values move between rows), then inserts.
    for (const step of plan.steps) {
      step.deleted = 0;
      for (const part of chunked(step.remove, chunk)) step.deleted += (await rowsOf(target, deleteRowsSql(step), [`[${part.join(',')}]`])).length;
      const rowsAtATime = step.ordered ? 1 : chunk;
      const update = updateRowsSql(step);
      step.updated = update ? await copyRows({ source, target, step, keys: step.update, sql: update, chunk: rowsAtATime }) : 0;
      const carry = carrySql(step);
      step.carried = carry ? await copyRows({ source, target, step, keys: step.carry, sql: carry, chunk: rowsAtATime }) : 0;
      step.inserted = await copyRows({ source, target, step, keys: step.insert, sql: insertMissingSql(step), chunk });
    }
    for (const seq of plan.sequences) {
      const sourceLast = seq.sourceSequence ? (await rowsOf(source, LAST_VALUE_SQL, [seq.sourceSequence]))[0]?.last ?? null : null;
      seq.value = (await rowsOf(target, setSequenceSql(seq), [seq.sequence, sourceLast]))[0]?.value ?? null;
    }
    // The marker that refuses any later run (in the same transaction: it exists only if the copy committed).
    await target.query(`CREATE TABLE ${COPIED_BACK_MARKER} (copied_at timestamptz NOT NULL DEFAULT now(), tool text NOT NULL)`);
    await target.query(`INSERT INTO ${COPIED_BACK_MARKER} (tool) VALUES ('scripts/fleet/control-copy.mjs back')`);
    await target.query('COMMIT');
    open = false;
    return { ...summary(mode, apply, plan), result: 'applied' };
  } catch (error) {
    if (open) await target.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    await source.query('ROLLBACK').catch(() => {});
  }
}

// ---- Storage over the S3 protocol.

/** AWS URI encoding: every byte but A-Z a-z 0-9 _ . ~ - is %XX; '/' kept when asked (as signAwsRequest encodes). */
function awsEncode(value, keepSlash = false) {
  let out = '';
  for (const byte of Buffer.from(String(value))) {
    const char = String.fromCharCode(byte);
    out += /[A-Za-z0-9_.~-]/.test(char) || (keepSlash && char === '/') ? char : `%${byte.toString(16).toUpperCase().padStart(2, '0')}`;
  }
  return out;
}

/**
 * A stack's storage through its S3 endpoint (…/storage/v1/s3), path style: {endpoint}/{bucket}/{name},
 * each request signed with SigV4 (signAwsRequest). Errors name the object and status, never a key or
 * signature; the provider's error text is not read.
 */
export function s3Storage({ endpoint, region, accessKeyId, secretAccessKey, fetchImpl = fetch, now = () => new Date() }) {
  const base = new URL(endpoint);
  if (base.protocol !== 'https:') throw new Refusal('An S3 storage endpoint must use HTTPS.');
  const basePath = base.pathname.replace(/\/+$/, '');
  const urlOf = (bucket, name) => {
    if (!/^[a-z0-9][a-z0-9._-]{0,62}$/.test(bucket)) throw new Error(`Refusing the bucket name ${JSON.stringify(bucket)}.`);
    const path = `${basePath}/${bucket}/${awsEncode(name, true)}`;
    const url = new URL(base);
    url.pathname = path;
    // A name with empty, "." or ".." parts would be read as another path: refused, never rewritten.
    if (url.pathname !== path || String(name).split('/').some((part) => part === '' || part === '.' || part === '..')) {
      throw new Error(`Refusing the object name ${JSON.stringify(`${bucket}/${name}`)}: it is not a plain path.`);
    }
    return url;
  };
  const send = async (method, bucket, name, body = Buffer.alloc(0), headers = {}) => {
    const url = urlOf(bucket, name);
    const signed = signAwsRequest({ method, url, region, accessKeyId, secretAccessKey, body, headers: { 'x-amz-content-sha256': sha256(body), ...headers }, now: now() });
    const response = await fetchImpl(url, { method, headers: signed.headers, body: method === 'GET' ? undefined : body });
    if (!response.ok) throw new Error(`S3 ${method} ${bucket}/${name} failed with status ${response.status}.`);
    return response;
  };
  return {
    async download(bucket, name) { return Buffer.from(await (await send('GET', bucket, name)).arrayBuffer()); },
    async upload(bucket, name, bytes, { contentType = 'application/octet-stream', cacheControl = null } = {}) {
      await send('PUT', bucket, name, Buffer.from(bytes), { 'content-type': contentType, ...(cacheControl ? { 'cache-control': cacheControl } : {}) });
    },
  };
}

// ---- The command.

/** Replaces every secret value from the environment (and the passwords inside the connection strings) in a text. */
export function redactor(env) {
  const pairs = [];
  for (const name of [...DB_ENV, ...S3_ENV.filter((n) => /KEY_ID|SECRET/.test(n))]) {
    const value = env[name];
    if (!value) continue;
    pairs.push([value, `<${name}>`]);
    try {
      const { password } = new URL(value);
      if (password) pairs.push([password, '<password>'], [decodeURIComponent(password), '<password>']);
    } catch { /* Not a URL. */ }
  }
  pairs.sort((a, b) => b[0].length - a[0].length);
  return (text) => pairs.reduce((out, [value, label]) => (value.length >= 4 ? out.split(value).join(label) : out), String(text));
}

export function parseArgs(args, ref = CONTROL_REF) {
  const [mode, ...rest] = args;
  if (mode === 'forward') throw new Error(FORWARD_DROPPED);
  if (mode !== 'back') throw new Error('Say back first.');
  const opts = { mode, apply: false, confirmOld: null };
  for (let i = 0; i < rest.length; i += 1) {
    const arg = rest[i];
    if (arg === '--apply') opts.apply = true;
    else if (arg === '--confirm-old') opts.confirmOld = rest[++i] ?? '';
    else throw new Error(`Unknown argument for ${mode}: ${arg}`);
  }
  if (opts.apply && opts.confirmOld !== ref) throw new Error(`Writing to OLD needs --apply --confirm-old ${ref}.`);
  return opts;
}

async function connectDb(url, { application }) {
  const client = new pg.Client({ connectionString: url, application_name: application, connectionTimeoutMillis: 20_000 });
  await client.connect();
  return client;
}

export async function main(args = process.argv.slice(2), { env = process.env, connectFn = connectDb, disconnect = (db) => db.end(),
  storageFor = s3Storage, systemIdOf = readSystemId, ref = CONTROL_REF, out = console.log, error = console.error } = {}) {
  let opts;
  try { opts = parseArgs(args, ref); } catch (cause) { error(`${cause.message}\n${USAGE}`); return 2; }
  const missing = [...DB_ENV, ...(opts.apply ? S3_ENV : [])].filter((name) => !env[name]);
  if (missing.length) { error(`Missing in the environment: ${missing.join(', ')}.`); return 2; }
  const redact = redactor(env);
  const opened = [];
  try {
    const storage = opts.apply ? Object.fromEntries(['old', 'new'].map((side) => {
      const name = (part) => env[`CONTROL_${side.toUpperCase()}_S3_${part}`];
      return [side, storageFor({ endpoint: name('ENDPOINT'), region: name('REGION'), accessKeyId: name('KEY_ID'), secretAccessKey: name('SECRET') })];
    })) : null;
    const dbs = {};
    for (const side of ['OLD', 'NEW']) {
      try { dbs[side] = await connectFn(env[`CONTROL_${side}_DB_URL`], { application: `wassel-control-copy:${opts.mode}` }); }
      catch (cause) { throw new Error(`Could not connect to ${side} (CONTROL_${side}_DB_URL): ${cause.message}`); }
      opened.push(dbs[side]);
    }
    const report = await copyControl({ ...opts, oldDb: dbs.OLD, newDb: dbs.NEW, storage, ref, systemIdOf });
    out(redact(JSON.stringify(report, null, 2)));
    if (report.result === 'refused') { error('Refused: the schemas differ (see drift). Bring the target to the same migrations first.'); return 2; }
    return report.attention ? 3 : 0;
  } catch (cause) {
    // Only the message: a database error's detail can quote a row.
    const refused = cause instanceof Refusal;
    error(redact(`${refused ? 'Refused' : 'Failed; the database writes were rolled back'}: ${cause.message}`));
    return refused ? 2 : 1;
  } finally {
    for (const db of opened) await Promise.resolve(disconnect(db)).catch(() => {});
  }
}

export const RETIRED = `control-copy is retired: Control's hosted project (${CONTROL_REF}) is deleted, so there is no OLD to copy back to. Control runs only on its Dammam stack.`;

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  console.error(RETIRED);
  process.exitCode = 2;
}

#!/usr/bin/env node
/**
 * Operates one company's PITR restore request through service-role SQL functions only.
 * Dry-run is the default. Applied writes need FLEET_ALLOW_PROVIDER_WRITES=1 and the normal
 * SUPABASE_ACCESS_TOKEN used by runSql. --start keeps a local JSON snapshot before marking progress;
 * --finish restores that request after the dashboard restore and prints, but never writes, wallet reconciliation.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { readOnly } from './lib/apply.mjs';
import { literal, readRegistry } from './lib/registry.mjs';
import { runSql } from './lib/supabase.mjs';

const DAY_MS = 24 * 60 * 60 * 1000;
const OFFSET_MS = 3 * 60 * 60 * 1000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const HELP = `Usage:
  node scripts/fleet/backups-restore.mjs --slug s --list
  node scripts/fleet/backups-restore.mjs --slug s --offer on|off [--apply]
  node scripts/fleet/backups-restore.mjs --slug s --decide <id> done|refused|cancelled --note <text> --confirmation <ref> [--apply]
  node scripts/fleet/backups-restore.mjs --slug s --start <id> --keep <operator-file.json> [--apply]
  node scripts/fleet/backups-restore.mjs --slug s --finish <id> --keep <operator-file.json> --restored-at <ISO> [--note <text>] [--confirmation <ref>] [--apply]

The --keep file must be outside .fleet, secrets, .env* and .kimi* paths. Dry-run writes neither
the database nor a snapshot file. Reads still use the company's read-only Management API query.`;

function valueAfter(args, index, name) {
  const value = args[index + 1];
  if (!value || value.startsWith('--')) throw new Error(`${name} needs a value.`);
  return value;
}

export function parseArguments(args) {
  const parsed = { apply: false, list: false };
  const actions = [];
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === '--help') return { help: true };
    if (arg === '--apply') { parsed.apply = true; continue; }
    if (arg === '--list') { parsed.list = true; actions.push('list'); continue; }
    if (['--slug', '--note', '--confirmation', '--keep', '--offer', '--restored-at'].includes(arg)) {
      const key = arg === '--restored-at' ? 'restoredAt' : arg.slice(2);
      parsed[key] = valueAfter(args, index, arg);
      index += 1;
      if (arg === '--offer') actions.push('offer');
      continue;
    }
    if (['--decide', '--start', '--finish'].includes(arg)) {
      const key = arg.slice(2);
      parsed[key] = valueAfter(args, index, arg);
      index += 1;
      if (key === 'decide') {
        parsed.decision = valueAfter(args, index, arg);
        index += 1;
      }
      actions.push(key);
      continue;
    }
    throw new Error(`Unknown argument: ${arg}`);
  }
  if (actions.length !== 1) throw new Error('Choose exactly one of --list, --offer, --decide, --start or --finish.');
  parsed.action = actions[0];
  if (!parsed.slug || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(parsed.slug)) throw new Error('Pass a valid --slug.');
  for (const key of ['decide', 'start', 'finish']) {
    if (parsed[key] !== undefined && !UUID.test(parsed[key])) throw new Error(`--${key} needs a request UUID.`);
  }
  if (parsed.action === 'offer' && !['on', 'off'].includes(parsed.offer)) throw new Error('--offer is on or off.');
  if (parsed.action === 'decide') {
    if (!['done', 'refused', 'cancelled'].includes(parsed.decision)) throw new Error('--decide needs done, refused or cancelled after its id.');
    if (!parsed.note?.trim()) throw new Error('--decide needs --note.');
    if (!parsed.confirmation?.trim()) throw new Error('--decide needs --confirmation.');
  }
  if (['start', 'finish'].includes(parsed.action)) assertKeepPath(parsed.keep);
  return parsed;
}

export function assertKeepPath(file) {
  if (!file?.trim()) throw new Error('Pass --keep <operator-file.json>.');
  const parts = resolve(file).split(sep);
  if (parts.some((part) => part === '.fleet' || part === 'secrets' || part.startsWith('.env') || part.startsWith('.kimi'))) {
    throw new Error('--keep must name an ordinary operator working file, never a secret or fleet-secret path.');
  }
  return resolve(file);
}

const pad = (value) => String(value).padStart(2, '0');

export function formatRiyadh(value, now = new Date()) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) throw new Error('The request has an invalid timestamp.');
  const shifted = new Date(date.getTime() + OFFSET_MS);
  const currentYear = new Date(now.getTime() + OFFSET_MS).getUTCFullYear();
  const year = shifted.getUTCFullYear() === currentYear ? '' : ` ${shifted.getUTCFullYear()}`;
  const hour = shifted.getUTCHours() % 12 || 12;
  const period = shifted.getUTCHours() < 12 ? 'AM' : 'PM';
  return `${WEEKDAYS[shifted.getUTCDay()]} ${shifted.getUTCDate()} ${MONTHS[shifted.getUTCMonth()]}${year} · ${hour}:${pad(shifted.getUTCMinutes())} ${period}`;
}

export const actBy = (request) => new Date(new Date(request.restore_to).getTime() + 7 * DAY_MS);

function walletRows(snapshot) {
  const wallet = snapshot?.wallet;
  if (!wallet || typeof wallet !== 'object') return [];
  const ledger = Array.isArray(wallet.ledgerEntries) ? wallet.ledgerEntries : [];
  const topUps = Array.isArray(wallet.topUps) ? wallet.topUps : [];
  const addons = Array.isArray(wallet.addonRequests) ? wallet.addonRequests : [];
  return [
    ...ledger.map((row) => ({
      kind: String(row.ref ?? '').startsWith('renew:') ? 'subscription renewal' : `wallet ledger ${row.kind ?? 'entry'}`,
      id: String(row.id ?? ''), at: row.at, amountSar: row.amount_sar, ref: row.ref ?? null,
    })),
    ...topUps.map((row) => ({
      kind: 'wallet top-up', id: String(row.id ?? ''), at: row.created_at, amountSar: row.net_sar,
      grossSar: row.gross_sar, method: row.method, moyasarId: row.provider_ref ?? null, bankRef: row.bank_ref ?? null,
    })),
    ...addons.map((row) => ({
      kind: 'add-on request', id: String(row.id ?? ''), at: row.created_at,
      item: row.item, quantity: row.quantity, state: row.state, ref: row.ref ?? null,
    })),
  ];
}

export function reconciliationLines(snapshot) {
  const rows = walletRows(snapshot);
  if (!rows.length) return ['No wallet ledger entries, top-ups, subscription renewals or add-on requests were recorded after the restore minute.'];
  return rows.map((row) => {
    const facts = [row.kind, `id ${row.id || 'not recorded'}`, `at ${row.at ?? 'unknown'}`];
    if (row.amountSar !== undefined) facts.push(`net SAR ${row.amountSar}`);
    if (row.grossSar !== undefined) facts.push(`gross SAR ${row.grossSar}`);
    if (row.ref) facts.push(`ref ${row.ref}`);
    if (row.item) facts.push(`${row.item}, quantity ${row.quantity}, ${row.state}`);
    if (row.kind === 'wallet top-up') {
      facts.push(row.method === 'transfer'
        ? `bank reference to reconcile ${row.bankRef ?? 'not recorded'}`
        : `Moyasar id to read back ${row.moyasarId ?? 'not recorded'}`);
    }
    return `- ${facts.join(' · ')}`;
  });
}

function resultOf(rows) {
  const value = rows?.[0]?.r;
  if (!value || typeof value !== 'object') throw new Error('The database returned no usable restore result.');
  return value;
}

function companyFrom(registry, slug) {
  const company = Object.values(registry?.companies ?? {}).find((entry) => entry?.slug === slug);
  if (!company?.ref) throw new Error(`No company ${slug} with a project ref exists in the fleet registry.`);
  return company;
}

function validSnapshot(snapshot, { id, slug }) {
  if (!snapshot || snapshot.format !== 'wassel.pitr-restore.v1' || snapshot.slug !== slug
      || snapshot.request?.id !== id || snapshot.request?.action !== 'restore'
      || !Number.isFinite(new Date(snapshot.request?.restore_to).getTime())) {
    throw new Error('The --keep file is not the matching restore snapshot for this company and request.');
  }
}

export const SERVICE_ROLE_SQL = 'SET LOCAL ROLE service_role;';
/** A restore that starts long after the snapshot can miss wallet rows written in between (BW4-11). */
export const SNAPSHOT_GAP_MINUTES = 15;

export async function main(args = process.argv.slice(2), deps = {}) {
  const options = parseArguments(args);
  const log = deps.log ?? console.log;
  if (options.help) { log(HELP); return { help: true }; }
  const env = deps.env ?? process.env;
  if (options.apply && env.FLEET_ALLOW_PROVIDER_WRITES !== '1') throw new Error('--apply requires FLEET_ALLOW_PROVIDER_WRITES=1.');
  if (options.apply && !env.SUPABASE_ACCESS_TOKEN) throw new Error('--apply requires SUPABASE_ACCESS_TOKEN; its value is never printed.');
  const registry = deps.registry ?? await readRegistry({
    source: 'file', file: deps.file ?? 'fleet/companies.json', allowFileFallback: false,
  });
  const company = companyFrom(registry, options.slug);
  const run = deps.runSqlFor ?? ((target, sql) => runSql(target.ref, sql));
  const now = typeof deps.now === 'function' ? deps.now() : deps.now ?? new Date();
  // The Management API and the connector run SQL as the database owner, with no role set, while every
  // operator function admits only service_role (BW4-10, RV5-1). SET LOCAL ROLE lasts for this one request,
  // which Postgres runs as a single transaction, the same way readOnly() relies on SET LOCAL.
  const call = async (sql, { read = false, purpose } = {}) => {
    const execute = read ? readOnly((query) => run(company, query)) : (query) => run(company, query);
    try { return resultOf(await execute(`${SERVICE_ROLE_SQL}\n${sql}`)); }
    catch (error) {
      if (error?.message === 'The database returned no usable restore result.') throw error;
      throw new Error(`The ${purpose ?? 'restore'} database call failed for ${options.slug}; provider detail redacted.`);
    }
  };

  if (options.action === 'list') {
    const requests = await call('SELECT app_private.backups_restore_list() AS r', { read: true, purpose: 'restore list' });
    if (!Array.isArray(requests)) throw new Error('The restore list was not an array.');
    if (!requests.length) log('No restore requests.');
    for (const request of requests) {
      const phase = request.state === 'requested' && request.progress === 'in_progress' ? 'in_progress' : request.state;
      log(`${request.id} · ${phase}`);
      log(`  Restore to ${formatRiyadh(request.restore_to, now)}`);
      if (request.state === 'requested') log(`  Act by ${formatRiyadh(actBy(request), now)}`);
      if (request.decided_note) log(`  Decision: ${request.decided_note}`);
      if (request.confirmation_ref) log(`  Confirmation: ${request.confirmation_ref}`);
    }
    return { action: 'list', requests };
  }

  if (options.action === 'offer') {
    const on = options.offer === 'on';
    if (!options.apply) {
      log(`DRY-RUN: would set backups.pitr_offered ${options.offer} for ${options.slug}; nothing was written.`);
      return { action: 'offer', offered: on, changed: false };
    }
    const result = await call(`SELECT app_private.backups_offer_set(${on ? 'true' : 'false'}) AS r`, { purpose: 'offer update' });
    log(`Set backups.pitr_offered ${options.offer} for ${options.slug}.`);
    return { action: 'offer', offered: on, changed: true, result };
  }

  if (options.action === 'decide') {
    const note = options.note.trim();
    const confirmation = options.confirmation.trim();
    if (!options.apply) {
      log(`DRY-RUN: would mark restore ${options.decide} ${options.decision} with the supplied note and confirmation; nothing was written.`);
      return { action: 'decide', changed: false };
    }
    const result = await call(`SELECT app_private.backups_request_decide_v2(${literal(options.decide)}::uuid,
      ${literal(options.decision)}, ${literal(note)}, ${literal(confirmation)}) AS r`, { purpose: 'restore decision' });
    log(`Marked restore ${options.decide} ${options.decision}; decision time and confirmation were recorded.`);
    return { action: 'decide', changed: true, result };
  }

  if (options.action === 'start') {
    const kept = assertKeepPath(options.keep);
    const value = await call(`SELECT app_private.backups_restore_snapshot(${literal(options.start)}::uuid) AS r`, { read: true, purpose: 'restore snapshot' });
    const deadline = actBy(value.request);
    if (deadline.getTime() < now.getTime()) throw new Error(`--start refused: the act-by time passed (${formatRiyadh(deadline, now)}).`);
    const snapshot = { ...value, slug: options.slug };
    const json = `${JSON.stringify(snapshot, null, 2)}\n`;
    log(json.trimEnd());
    if (!options.apply) {
      log(`DRY-RUN: would save ${kept} and mark the request in_progress; neither was written. Act by ${formatRiyadh(deadline, now)}.`);
      return { action: 'start', changed: false, snapshot };
    }
    await (deps.mkdir ?? mkdir)(dirname(kept), { recursive: true, mode: 0o700 });
    await (deps.writeFile ?? writeFile)(kept, json, { encoding: 'utf8', flag: 'wx', mode: 0o600 });
    const result = await call(`SELECT app_private.backups_restore_start(${literal(options.start)}::uuid) AS r`, { purpose: 'restore start' });
    log(`Saved ${kept} and marked restore ${options.start} in_progress. Act by ${formatRiyadh(deadline, now)}.`);
    log(`Start the restore in the Supabase dashboard now. Wallet rows written after ${formatRiyadh(snapshot.exportedAt, now)} are not in this file; a restore more than ${SNAPSHOT_GAP_MINUTES} minutes later needs a fresh --start.`);
    return { action: 'start', changed: true, snapshot, result };
  }

  const kept = assertKeepPath(options.keep);
  let snapshot;
  try { snapshot = JSON.parse(await (deps.readFile ?? readFile)(kept, 'utf8')); }
  catch (error) { throw new Error(`Could not read the kept restore snapshot: ${error.message}`); }
  validSnapshot(snapshot, { id: options.finish, slug: options.slug });
  if (options.apply && !options.restoredAt) throw new Error('--finish --apply requires --restored-at <ISO time the dashboard restore started>.');
  if (options.restoredAt) {
    const restoredAt = new Date(options.restoredAt);
    if (Number.isNaN(restoredAt.getTime())) throw new Error('--restored-at must be an ISO date and time.');
    const exportedAt = new Date(snapshot.exportedAt);
    const gapMinutes = (restoredAt.getTime() - exportedAt.getTime()) / 60_000;
    if (!(gapMinutes <= SNAPSHOT_GAP_MINUTES)) {
      log(`WARNING: the restore started ${Math.round(gapMinutes)} minutes after the snapshot (${formatRiyadh(snapshot.exportedAt, now)}). Wallet rows written in between are in neither the snapshot nor the restored database: the owner checks the ledger and Moyasar for that window too.`);
    }
  }
  log('Wallet reconciliation for the owner (read-only; no money rows are changed):');
  for (const line of reconciliationLines(snapshot)) log(line);
  if (!options.apply) {
    log(`DRY-RUN: would restore request ${options.finish} as done from ${kept}; no request or wallet row was written.`);
    return { action: 'finish', changed: false, reconciliation: reconciliationLines(snapshot) };
  }
  const result = await call(`SELECT app_private.backups_restore_finish(${literal(options.finish)}::uuid,
    ${literal(JSON.stringify(snapshot.request))}::jsonb,
    ${options.note?.trim() ? literal(options.note.trim()) : 'NULL'},
    ${options.confirmation?.trim() ? literal(options.confirmation.trim()) : 'NULL'}) AS r`, { purpose: 'restore finish' });
  log(`Restored request ${options.finish} as done. Wallet rows were not changed; reconcile every listed item with the owner.`);
  return { action: 'finish', changed: true, result, reconciliation: reconciliationLines(snapshot) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(`Stopped: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 2;
  });
}

/**
 * A direct connection to a company's own Supabase stack on Google (docs/cloud-run.md): Postgres on
 * the company's server in Dammam, reached through Google's IAP tunnel, because the server has no
 * public address. Used by the release scripts (runSql in lib/supabase.mjs, when FLEET_DB_TARGET is
 * set) and by scripts/db.mjs, the database tool for Claude sessions.
 *
 * The target is a company value, so it comes from the shell, never from the repository:
 *   project/zone/instance/secret[/user[/database[/port]]]
 * The password is read from Secret Manager (secret <secret> in <project>) into memory only: never
 * printed, logged or written. Only zones in me-central2 are accepted.
 *
 * Inside Google Cloud (the migration apply build, cloudbuild/chain-test.yaml) the tunnel is already open in a
 * container beside it and the build has read the secret itself: FLEET_DB_TUNNEL=none connects to FLEET_DB_HOST
 * (host:port, that container) with the password in FLEET_DB_PASSWORD, which Cloud Build fills from the same secret.
 * The identity check (expectRef) and everything after it are the same.
 */
import { execFile, execFileSync, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { connect as connectSocket, createServer } from 'node:net';
import { join } from 'node:path';
import pg from 'pg';

const NAME = /^[a-z][a-z0-9-]{0,62}$/;

/** "project/zone/instance/secret[/user[/database[/port]]]" → the target, or an error naming what is wrong. */
export function parseTarget(text) {
  const parts = String(text ?? '').trim().split('/');
  const [project, zone, instance, secret, user = 'postgres', database = 'postgres', port = '5432'] = parts;
  if (parts.length < 4 || parts.length > 7) throw new Error('The database target is project/zone/instance/secret[/user[/database[/port]]].');
  if (!/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(project)) throw new Error('The target names no valid Google project.');
  if (!/^me-central2-[a-z]$/.test(zone)) throw new Error('The target\'s zone must be in Dammam (me-central2).');
  if (!NAME.test(instance)) throw new Error('The target names no valid server.');
  // secret, or secret#KEY: the KEY= line of a secret that holds a settings (.env) file, such as the stack's own.
  if (!/^[A-Za-z0-9_-]{1,255}(#[A-Z][A-Z0-9_]{0,63})?$/.test(secret)) throw new Error('The target names no valid secret.');
  if (!/^[a-z_][a-z0-9_.-]{0,62}$/.test(user) || !/^[a-z_][a-z0-9_]{0,62}$/.test(database)) throw new Error('The target names no valid database user or database.');
  if (!/^[0-9]{2,5}$/.test(port)) throw new Error('The target names no valid port.');
  return { project, zone, instance, secret, user, database, port: Number(port) };
}

/** The value of KEY in a settings (.env) text; null when it has none. */
export function settingFrom(text, key) {
  for (const line of String(text).split(/\r?\n/)) {
    const match = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (!match || match[1] !== key) continue;
    const value = match[2].trim();
    return /^(['"])(.*)\1$/.test(value) ? value.slice(1, -1) : value;
  }
  return null;
}

/** The target as it may be logged: everything but the password, which it never holds. */
export const describeTarget = (t) => `${t.project}/${t.zone}/${t.instance} ${t.user}@${t.database}:${t.port}`;

/** gcloud on this machine: GCLOUD, else the Windows installer's place, else the PATH. */
export function gcloudCommand(env = process.env) {
  if (env.GCLOUD) return env.GCLOUD;
  const windows = env.LOCALAPPDATA && join(env.LOCALAPPDATA, 'Google', 'Cloud SDK', 'google-cloud-sdk', 'bin', 'gcloud.cmd');
  return process.platform === 'win32' && windows && existsSync(windows) ? windows : 'gcloud';
}

/**
 * How to start gcloud. On Windows it is a .cmd file, which Node starts only through the shell: then one
 * command line, with the program's path quoted (it holds "Cloud SDK"). Every argument is checked by
 * parseTarget first, so the shell sees no metacharacters in them.
 */
function gcloudCall(gcloud, args) {
  if (process.platform === 'win32' && /\.cmd$/i.test(gcloud)) {
    if (args.some((arg) => /["&|<>^%!\s]/.test(arg))) throw new Error('Refusing a gcloud argument the Windows shell would read.');
    return { file: `"${gcloud}" ${args.join(' ')}`, args: [], shell: true };
  }
  return { file: gcloud, args, shell: false };
}

function readSecret(target, gcloud) {
  const [name, key] = target.secret.split('#');
  const call = gcloudCall(gcloud, ['secrets', 'versions', 'access', 'latest', `--secret=${name}`, `--project=${target.project}`]);
  return new Promise((resolve, reject) => {
    execFile(call.file, call.args,
      { shell: call.shell, maxBuffer: 256 * 1024, windowsHide: true }, (error, stdout) => {
        if (error) return reject(new Error(`Could not read the secret ${name} in ${target.project} (is gcloud signed in, and may you read it?).`));
        const value = key ? settingFrom(stdout, key) : String(stdout).replace(/\r?\n$/, '');
        if (!value) return reject(new Error(`The secret ${name} holds no ${key}.`));
        resolve(value);
      });
  });
}

function freePort() {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => { const { port } = server.address(); server.close(() => resolve(port)); });
  });
}

function stopTunnel(child) {
  if (!child?.pid || child.exitCode !== null) return;
  try {
    if (process.platform === 'win32') execFileSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
    else process.kill(-child.pid, 'SIGTERM');
  } catch { /* Already gone. */ }
}

function accepts(port) {
  return new Promise((resolve) => {
    const socket = connectSocket({ host: '127.0.0.1', port }, () => { socket.destroy(); resolve(true); });
    socket.on('error', () => resolve(false));
  });
}

/**
 * The tunnel: by default SSH through IAP (port 22, the only port the stack's firewall opens to IAP,
 * plan §4.3) forwarding a local port to the database port on the server itself. With
 * FLEET_DB_TUNNEL=port, IAP's TCP tunnel straight to the database port (that port must be open to IAP).
 */
export function tunnelArgs(target, port, direct = false) {
  if (direct) {
    return ['compute', 'start-iap-tunnel', target.instance, String(target.port), `--local-host-port=127.0.0.1:${port}`, `--zone=${target.zone}`, `--project=${target.project}`];
  }
  // --command: with no command, gcloud on Windows starts putty.exe, which opens a window on the screen for the whole
  // tunnel; with one, it starts plink.exe (and ssh -T elsewhere), which has none. -N still runs nothing on the server
  // (plink and ssh both skip the command), so `true` is never run; the port forward is the same either way.
  return ['compute', 'ssh', target.instance, `--zone=${target.zone}`, `--project=${target.project}`, '--tunnel-through-iap', '--quiet',
    '--strict-host-key-checking=no', '--command=true', '--', '-N', '-L', `127.0.0.1:${port}:127.0.0.1:${target.port}`];
}

async function openTunnel(target, gcloud, env = process.env) {
  const port = await freePort();
  const direct = env.FLEET_DB_TUNNEL === 'port';
  const call = gcloudCall(gcloud, tunnelArgs(target, port, direct));
  const child = spawn(call.file, call.args, { shell: call.shell, detached: process.platform !== 'win32', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  process.once('exit', () => stopTunnel(child));
  let said = '';
  let closed = null;
  child.stdout.on('data', (chunk) => { said += chunk; });
  child.stderr.on('data', (chunk) => { said += chunk; });
  child.once('exit', (code) => { closed = code; });
  const deadline = Date.now() + 45_000;
  for (;;) {
    if (closed !== null) throw new Error(`The tunnel to ${target.instance} closed (${closed}): ${said.slice(-400)}`);
    if ((!direct || /Listening on port/i.test(said)) && await accepts(port)) break;
    if (Date.now() > deadline) { stopTunnel(child); throw new Error(`The tunnel to ${target.instance} did not open in 45 s: ${said.slice(-400)}`); }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  // Idle, the tunnel must not keep a finished script alive; the exit handler stops it.
  child.unref();
  child.stdout.unref?.();
  child.stderr.unref?.();
  return { child, port };
}

/**
 * FLEET_DB_TUNNEL=none: a tunnel someone else opened (host:port in FLEET_DB_HOST) and the password Cloud Build read
 * (FLEET_DB_PASSWORD). The password is taken out of the environment, so nothing this process starts inherits it.
 */
let openedPassword = null;
export function openedTunnel(env = process.env) {
  const match = /^([a-z0-9][a-z0-9.-]{0,252}):([0-9]{2,5})$/i.exec(String(env.FLEET_DB_HOST ?? '').trim());
  if (!match) throw new Error('FLEET_DB_TUNNEL=none needs FLEET_DB_HOST=host:port, the tunnel that is already open.');
  if (env.FLEET_DB_PASSWORD) {
    openedPassword = String(env.FLEET_DB_PASSWORD).replace(/\r?\n$/, '');
    delete env.FLEET_DB_PASSWORD; // kept here for a reconnect, never in what a child process inherits
  }
  if (!openedPassword) throw new Error('FLEET_DB_TUNNEL=none needs the password in FLEET_DB_PASSWORD (Cloud Build reads it from Secret Manager).');
  return { child: null, host: match[1], port: Number(match[2]), password: openedPassword };
}

// What the Management API's database/query answers, so release code reads the same values both ways:
// bigints as numbers when exact, dates and times as Postgres writes them.
const RAW = new Set([1082, 1083, 1114, 1184, 1266]);
const types = {
  getTypeParser(oid, format) {
    if (oid === 20) return (value) => { const n = Number(value); return Number.isSafeInteger(n) ? n : value; };
    if (RAW.has(oid)) return (value) => value;
    return pg.types.getTypeParser(oid, format);
  },
};

/**
 * The refs a database is bound to (fleet.identity, written by the first release); [] when it has none
 * yet. Two queries, because Postgres resolves every table a statement names before running it: one
 * statement that reads fleet.identity fails where the table does not exist, whatever its CASE says.
 */
export const IDENTITY_EXISTS_SQL = "SELECT to_regclass('fleet.identity') IS NOT NULL AS bound";
export const IDENTITY_SQL = "SELECT coalesce(json_agg(ref ORDER BY ref), '[]'::json) AS refs FROM fleet.identity";

/**
 * Throws unless the database is bound to exactly `ref` (fleet.identity). A database not bound yet
 * passes only with allowUnbound (a company's very first release, which binds it).
 */
export function checkIdentity(refs, ref, { allowUnbound = false } = {}) {
  const list = Array.isArray(refs) ? refs : [];
  if (list.length === 0 && allowUnbound) return;
  if (list.length !== 1 || list[0] !== ref) {
    throw new Error(`This database is bound to ${list.length ? list.join(', ') : 'no company'}, not ${ref}: refusing to use it.`);
  }
}

/**
 * Opens one connection. `readOnly` makes every transaction of the session read-only by default.
 * `expectRef`: refuse the database unless fleet.identity holds exactly that company (checkIdentity).
 * The connection reports `dead` once it or its tunnel fails, so a caller can open a new one.
 */
export async function connect(target, { readOnly = true, application = 'wassel-fleet', env = process.env, statementTimeoutMs = 0,
  expectRef = null, allowUnbound = false, openTunnelFn = openTunnel, readSecretFn = readSecret, Client = pg.Client } = {}) {
  const gcloud = gcloudCommand(env);
  const opened = env.FLEET_DB_TUNNEL === 'none' ? openedTunnel(env) : null;
  const password = opened ? opened.password : await readSecretFn(target, gcloud);
  const tunnel = opened ?? await openTunnelFn(target, gcloud, env);
  const options = [readOnly ? '-c default_transaction_read_only=on' : '', statementTimeoutMs ? `-c statement_timeout=${statementTimeoutMs}` : ''].filter(Boolean).join(' ');
  const client = new Client({ host: tunnel.host ?? '127.0.0.1', port: tunnel.port, user: target.user, database: target.database, password,
    application_name: application, connectionTimeoutMillis: 20_000, types, ...(options ? { options } : {}) });
  try { await client.connect(); } catch (error) { stopTunnel(tunnel.child); throw new Error(`Could not connect to ${describeTarget(target)}: ${error.message}`); }
  const stream = client.connection?.stream;
  stream?.unref?.();
  const state = { dead: false };
  const die = () => { state.dead = true; };
  client.on('error', die);
  client.on('end', die);
  tunnel.child?.once?.('exit', die);
  const run = async (config) => {
    stream?.ref?.();
    try {
      const result = await client.query(config);
      return (Array.isArray(result) ? result : [result]).map((r) => ({ command: r.command, rowCount: r.rowCount, rows: r.rows ?? [] }));
    } finally { stream?.unref?.(); }
  };
  const db = {
    target,
    get dead() { return state.dead; },
    /** Runs one SQL text (simple protocol: one implicit transaction) and returns every statement's rows. */
    query: (sql) => run(sql),
    /** Runs exactly one statement (extended protocol: Postgres refuses a second one in the text). */
    async one(sql) { return (await run({ text: sql, queryMode: 'extended' }))[0]; },
    /** The refs fleet.identity binds this database to. */
    async identity() {
      if (!(await run({ text: IDENTITY_EXISTS_SQL, queryMode: 'extended' }))[0].rows[0]?.bound) return [];
      return (await run({ text: IDENTITY_SQL, queryMode: 'extended' }))[0].rows[0]?.refs ?? [];
    },
    async close() { stream?.ref?.(); try { await client.end(); } finally { stopTunnel(tunnel.child); } },
  };
  if (expectRef) {
    try { checkIdentity(await db.identity(), expectRef, { allowUnbound }); } catch (error) { await db.close().catch(() => {}); throw error; }
  }
  return db;
}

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
 */
import { execFile, execFileSync, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createServer } from 'node:net';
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
  if (!/^[A-Za-z0-9_-]{1,255}$/.test(secret)) throw new Error('The target names no valid secret.');
  if (!/^[a-z_][a-z0-9_.-]{0,62}$/.test(user) || !/^[a-z_][a-z0-9_]{0,62}$/.test(database)) throw new Error('The target names no valid database user or database.');
  if (!/^[0-9]{2,5}$/.test(port)) throw new Error('The target names no valid port.');
  return { project, zone, instance, secret, user, database, port: Number(port) };
}

/** The target as it may be logged: everything but the password, which it never holds. */
export const describeTarget = (t) => `${t.project}/${t.zone}/${t.instance} ${t.user}@${t.database}:${t.port}`;

/** gcloud on this machine: GCLOUD, else the Windows installer's place, else the PATH. */
export function gcloudCommand(env = process.env) {
  if (env.GCLOUD) return env.GCLOUD;
  const windows = env.LOCALAPPDATA && join(env.LOCALAPPDATA, 'Google', 'Cloud SDK', 'google-cloud-sdk', 'bin', 'gcloud.cmd');
  return process.platform === 'win32' && windows && existsSync(windows) ? windows : 'gcloud';
}

// Every argument is checked by parseTarget, so a .cmd shell on Windows (which Node requires) sees no metacharacters.
const viaShell = (command) => process.platform === 'win32' && /\.cmd$/i.test(command);

function readSecret(target, gcloud) {
  return new Promise((resolve, reject) => {
    execFile(gcloud, ['secrets', 'versions', 'access', 'latest', `--secret=${target.secret}`, `--project=${target.project}`],
      { shell: viaShell(gcloud), maxBuffer: 64 * 1024, windowsHide: true }, (error, stdout) => {
        if (error) reject(new Error(`Could not read the secret ${target.secret} in ${target.project} (is gcloud signed in, and may you read it?).`));
        else resolve(String(stdout).replace(/\r?\n$/, ''));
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

async function openTunnel(target, gcloud) {
  const port = await freePort();
  const child = spawn(gcloud, ['compute', 'start-iap-tunnel', target.instance, String(target.port), `--local-host-port=127.0.0.1:${port}`,
    `--zone=${target.zone}`, `--project=${target.project}`], { shell: viaShell(gcloud), detached: process.platform !== 'win32', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  process.once('exit', () => stopTunnel(child));
  let said = '';
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`The IAP tunnel to ${target.instance} did not open in 30 s: ${said.slice(-400)}`)), 30_000);
    const listen = (chunk) => { said += chunk; if (/Listening on port/i.test(said)) { clearTimeout(timer); resolve(); } };
    child.stdout.on('data', listen);
    child.stderr.on('data', listen);
    child.once('exit', (code) => { clearTimeout(timer); reject(new Error(`The IAP tunnel to ${target.instance} closed (${code}): ${said.slice(-400)}`)); });
  });
  // Idle, the tunnel must not keep a finished script alive; the exit handler stops it.
  child.unref();
  child.stdout.unref?.();
  child.stderr.unref?.();
  return { child, port };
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
 * Opens one connection. `readOnly` makes every transaction of the session read-only; the
 * database tool adds its own checks on top (scripts/db.mjs).
 */
export async function connect(target, { readOnly = true, application = 'wassel-fleet', env = process.env, statementTimeoutMs = 0,
  openTunnelFn = openTunnel, readSecretFn = readSecret, Client = pg.Client } = {}) {
  const gcloud = gcloudCommand(env);
  const password = await readSecretFn(target, gcloud);
  const tunnel = await openTunnelFn(target, gcloud);
  const options = [readOnly ? '-c default_transaction_read_only=on' : '', statementTimeoutMs ? `-c statement_timeout=${statementTimeoutMs}` : ''].filter(Boolean).join(' ');
  const client = new Client({ host: '127.0.0.1', port: tunnel.port, user: target.user, database: target.database, password,
    application_name: application, connectionTimeoutMillis: 20_000, types, ...(options ? { options } : {}) });
  try { await client.connect(); } catch (error) { stopTunnel(tunnel.child); throw new Error(`Could not connect to ${describeTarget(target)}: ${error.message}`); }
  const stream = client.connection?.stream;
  stream?.unref?.();
  client.on('error', () => { /* A dropped idle connection: the next query reconnects or fails visibly. */ });
  return {
    target,
    /** Runs one SQL text (simple protocol: one implicit transaction) and returns every statement's rows. */
    async query(sql) {
      stream?.ref?.();
      try {
        const result = await client.query(sql);
        return (Array.isArray(result) ? result : [result]).map((r) => ({ command: r.command, rowCount: r.rowCount, rows: r.rows ?? [] }));
      } finally { stream?.unref?.(); }
    },
    async close() { try { await client.end(); } finally { stopTunnel(tunnel.child); } },
  };
}

#!/usr/bin/env node
/**
 * Where a machine's disk goes while the screen checks run (7 Dec 2026).
 *
 * In run 47822624498 two checks on GitHub's machines each took about 30 GB in about two minutes: chats.mjs started
 * with 32,753 MB free and ended with 5,571 MB, and clientpage.mjs went from 32,673 MB to 2,697 MB. The browser keeps
 * its shared memory in files under /tmp (Playwright launches Chromium with --disable-dev-shm-usage), so it then failed
 * its requests with net::ERR_INSUFFICIENT_RESOURCES. The same checks passed in the run before, with the disk to spare.
 *
 * whereTheDiskWent() names where the space is: the biggest of the folders given, and the deleted files that processes
 * still hold open or mapped (space du cannot see, as a browser's shared memory files are), by process and folder.
 * scripts/ci/screens.mjs uses it for each check, in the browser container; the screens job of
 * .github/workflows/ci.yml runs it on the runner itself as root, which also sees Docker's own folders:
 *
 *   node scripts/ci/disk-use.mjs --watch <folder> [--every 5] [--below 12288]   free disk every few seconds, and where
 *                                                                                it went when less than --below MB are free
 *   node scripts/ci/disk-use.mjs --report <folder>                               the lowest reading and what was found
 *
 * It reads only; it never deletes anything.
 */
import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, readlinkSync, statfsSync, statSync } from 'node:fs';
import { join, posix } from 'node:path';
import { fileURLToPath } from 'node:url';

const MB = 1024 * 1024;

/** Free disk at `path` in whole MB (what an unprivileged writer can still use), or null when unreadable. */
export function freeMb(path) {
  try {
    const stats = statfsSync(path);
    return Math.round((stats.bavail * stats.bsize) / MB);
  } catch {
    return null;
  }
}

/** The biggest of `paths` (folders or files, on one filesystem each), largest first: [{ path, mb }]. */
export function biggestFolders(paths, limit = 8) {
  const existing = paths.filter((path) => existsSync(path));
  if (!existing.length) return [];
  const du = spawnSync('du', ['-sxm', ...existing], { encoding: 'utf8', timeout: 30_000, maxBuffer: 4 * MB });
  return parseDu(du.stdout ?? '').filter((entry) => entry.mb > 0).sort((a, b) => b.mb - a.mb).slice(0, limit);
}

/** `du -sm` output to [{ path, mb }]. */
export function parseDu(text) {
  return text.split('\n').map((line) => line.match(/^(\d+)\s+(.+)$/)).filter(Boolean).map(([, mb, path]) => ({ path, mb: Number(mb) }));
}

/**
 * The deleted files a /proc/<pid>/maps text maps, as [{ key, path, bytes }]: one per file (device and inode), its
 * size the largest mapping of it (an upper bound: a mapping may cover only part of a file). RAM-backed ones are left
 * out (/dev/shm, memfd, SysV), since they take no disk.
 */
export function deletedMappings(maps) {
  const files = new Map();
  for (const line of maps.split('\n')) {
    const match = line.match(/^([0-9a-f]+)-([0-9a-f]+)\s+\S+\s+\S+\s+(\S+)\s+(\d+)\s+(\/.*) \(deleted\)$/);
    if (!match) continue;
    const [, start, end, device, inode, path] = match;
    if (inode === '0' || path.startsWith('/dev/shm/') || path.startsWith('/memfd:') || path.startsWith('/SYSV')) continue;
    const key = `${deviceNumber(device)}:${inode}`;
    const bytes = Number(BigInt(`0x${end}`) - BigInt(`0x${start}`));
    const known = files.get(key);
    if (!known || bytes > known.bytes) files.set(key, { key, path, bytes });
  }
  return [...files.values()];
}

/** maps' device (major:minor in hex) as stat gives it (the kernel's encoding), so one file has one key either way. */
export function deviceNumber(device) {
  const [major, minor] = device.split(':').map((part) => Number.parseInt(part, 16));
  return (minor & 0xff) | (major << 8) | ((minor & ~0xff) << 12);
}

/** A deleted file's folder and a name with its random ending replaced: /tmp/.org.chromium.Chromium.* */
export function fileKind(path) {
  // A runner's (Linux) path, named with / on any computer.
  const name = posix.basename(path).replace(/[A-Za-z0-9]{6,}$/, '*');
  return posix.join(posix.dirname(path), name);
}

/**
 * Deleted files that processes still hold, by process name and kind of file, largest first:
 * [{ process, kind, files, mb }]. Each file counts once (by device and inode), on the first process seen holding it;
 * an open file counts the space it takes on disk, a file only mapped counts its largest mapping.
 */
export function heldDeletedFiles(proc = '/proc', limit = 6) {
  let pids;
  try {
    pids = readdirSync(proc).filter((name) => /^\d+$/.test(name));
  } catch {
    return [];
  }
  const seen = new Set();
  const groups = new Map();
  const add = (pid, key, path, bytes) => {
    if (seen.has(key)) return;
    seen.add(key);
    let name = '?';
    try { name = readFileSync(join(proc, pid, 'comm'), 'utf8').trim(); } catch { /* gone */ }
    const group = `${name}\t${fileKind(path)}`;
    const known = groups.get(group) ?? { process: name, kind: fileKind(path), files: 0, bytes: 0 };
    known.files += 1;
    known.bytes += bytes;
    groups.set(group, known);
  };
  for (const pid of pids) {
    let fds = [];
    try { fds = readdirSync(join(proc, pid, 'fd')); } catch { /* gone or not ours */ }
    for (const fd of fds) {
      try {
        const link = readlinkSync(join(proc, pid, 'fd', fd));
        if (!link.endsWith(' (deleted)') || !link.startsWith('/') || link.startsWith('/dev/shm/') || link.startsWith('/memfd:')) continue;
        const stats = statSync(join(proc, pid, 'fd', fd));
        if (!stats.isFile()) continue;
        add(pid, `${stats.dev}:${stats.ino}`, link.slice(0, -' (deleted)'.length), stats.blocks * 512);
      } catch { /* closed meanwhile */ }
    }
  }
  for (const pid of pids) {
    let maps = '';
    try { maps = readFileSync(join(proc, pid, 'maps'), 'utf8'); } catch { continue; }
    for (const file of deletedMappings(maps)) add(pid, file.key, file.path, file.bytes);
  }
  return [...groups.values()].map(({ bytes, ...group }) => ({ ...group, mb: Math.round(bytes / MB) }))
    .filter((group) => group.mb > 0).sort((a, b) => b.mb - a.mb).slice(0, limit);
}

/**
 * The processes whose environment holds `name=value` (as /proc/<pid>/environ shows it), but not this one:
 * [{ pid, name }]. A process started for one screen check inherits its marker (scripts/ci/screens.mjs), the
 * browser's own processes included, so this finds what a check left running after it ended. None without /proc.
 */
export function processesMarked(name, value, proc = '/proc') {
  let pids;
  try {
    pids = readdirSync(proc).filter((entry) => /^\d+$/.test(entry) && Number(entry) !== process.pid);
  } catch {
    return [];
  }
  const entry = `${name}=${value}`;
  const found = [];
  for (const pid of pids) {
    try {
      if (!readFileSync(join(proc, pid, 'environ'), 'utf8').split('\0').includes(entry)) continue;
      let comm = '?';
      try { comm = readFileSync(join(proc, pid, 'comm'), 'utf8').trim(); } catch { /* gone */ }
      found.push({ pid: Number(pid), name: comm });
    } catch { /* gone, or not readable */ }
  }
  return found;
}

/**
 * Stops the processes marked `name=value` (processesMarked) and waits up to `waitMs` for them to end, so the disk and
 * the processor they held are free for the next check. Returns what it stopped.
 */
export function stopMarked(name, value, { proc = '/proc', waitMs = 10_000, kill = (pid) => process.kill(pid, 'SIGKILL') } = {}) {
  const left = processesMarked(name, value, proc);
  for (const { pid } of left) {
    try { kill(pid); } catch { /* already gone */ }
  }
  const until = Date.now() + waitMs;
  const pause = new Int32Array(new SharedArrayBuffer(4));
  while (left.length && Date.now() < until && processesMarked(name, value, proc).length) Atomics.wait(pause, 0, 0, 100);
  return left;
}

/** Lines saying where the disk went: the biggest of `folders` and the deleted files processes still hold. */
export function whereTheDiskWent(folders, { proc = '/proc' } = {}) {
  const big = biggestFolders(folders);
  const held = heldDeletedFiles(proc);
  return [
    `  biggest folders: ${big.length ? big.map(({ path, mb }) => `${path} ${mb} MB`).join(', ') : 'none over 1 MB'}`,
    `  deleted files still held: ${held.length ? held.map(({ process, kind, files, mb }) => `${process} ${mb} MB in ${files} ${kind}`).join(', ') : 'none'}`,
  ];
}

/** The runner's own folders worth measuring, and Docker's biggest container layers. */
function runnerFolders() {
  const layers = [];
  for (const root of ['/var/lib/docker/overlay2', '/var/lib/docker/containers']) {
    try { for (const name of readdirSync(root)) layers.push(join(root, name)); } catch { /* no Docker */ }
  }
  return ['/tmp', '/var/tmp', '/var/crash', '/var/log', '/home/runner', '/root', '/mnt', ...layers];
}

async function watch(folder, { every, below }) {
  mkdirSync(folder, { recursive: true });
  let lastLook = 0;
  for (;;) {
    const free = freeMb('/');
    const now = new Date();
    appendFileSync(join(folder, 'samples'), `${now.toISOString().slice(11, 19)} ${free}\n`);
    if (free !== null && free < below && now - lastLook >= 60_000) {
      lastLook = now;
      appendFileSync(join(folder, 'found'), `${now.toISOString().slice(11, 19)}: ${free} MB free\n${whereTheDiskWent(runnerFolders()).join('\n')}\n`);
    }
    await new Promise((resolve) => setTimeout(resolve, every * 1000));
  }
}

function report(folder) {
  const samples = existsSync(join(folder, 'samples')) ? readFileSync(join(folder, 'samples'), 'utf8').trim().split('\n').filter(Boolean) : [];
  const readings = samples.map((line) => line.split(' ')).filter(([, mb]) => mb !== 'null').map(([at, mb]) => ({ at, mb: Number(mb) }));
  if (!readings.length) {
    console.log('No disk readings (the watcher did not start).');
    return;
  }
  const lowest = readings.reduce((low, reading) => (reading.mb < low.mb ? reading : low));
  console.log(`The runner's disk during the checks: ${readings[0].mb} MB free at ${readings[0].at}, lowest ${lowest.mb} MB at ${lowest.at}, ${readings.at(-1).mb} MB at ${readings.at(-1).at} (${readings.length} readings).`);
  const found = existsSync(join(folder, 'found')) ? readFileSync(join(folder, 'found'), 'utf8').trim() : '';
  console.log(found ? `Where it went when it ran low:\n${found}` : 'It never ran low enough to look where it went.');
}

function option(args, name, fallback) {
  const at = args.indexOf(name);
  return at === -1 ? fallback : args[at + 1];
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const args = process.argv.slice(2);
  if (args.includes('--watch')) {
    await watch(option(args, '--watch'), { every: Number(option(args, '--every', 5)), below: Number(option(args, '--below', 12_288)) });
  } else if (args.includes('--report')) {
    report(option(args, '--report'));
  } else {
    console.error('Usage: node scripts/ci/disk-use.mjs --watch <folder> [--every 5] [--below 12288] | --report <folder>');
    process.exitCode = 1;
  }
}

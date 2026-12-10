import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { deletedMappings, deviceNumber, fileKind, freeMb, heldDeletedFiles, parseDu, processesMarked, stopMarked } from './disk-use.mjs';
import { CHECK_MARK, DISK_TAKEN_MB, leftOver, watchDisk } from './screens.mjs';

// Windows refuses symbolic links unless Developer Mode is on; that case runs on GitHub's Linux machines.
const CAN_LINK = canLink();
function canLink() {
  const dir = mkdtempSync(join(tmpdir(), 'can-link-'));
  try { symlinkSync('target', join(dir, 'link')); return true; } catch { return false; } finally { rmSync(dir, { recursive: true, force: true }); }
}

const made = [];
afterAll(() => { for (const dir of made) rmSync(dir, { recursive: true, force: true }); });

describe('where the disk goes', () => {
  it('reads free disk in MB, and null for a path that is not there', () => {
    expect(freeMb(tmpdir())).toBeGreaterThan(0);
    expect(freeMb('/no/such/path/here')).toBeNull();
  });

  it('reads du output', () => {
    expect(parseDu('1203\t/tmp\n0\t/var/crash\n17\t/w/node_modules/.vite-screen-chats\n')).toEqual([
      { path: '/tmp', mb: 1203 }, { path: '/var/crash', mb: 0 }, { path: '/w/node_modules/.vite-screen-chats', mb: 17 },
    ]);
  });

  it("counts a deleted file's largest mapping once, and leaves out RAM-backed files", () => {
    const maps = [
      '7f0000000000-7f0000200000 rw-s 00000000 08:01 1234 /tmp/.org.chromium.Chromium.Ab12Cd (deleted)',
      '7f0000400000-7f0000500000 rw-s 00000000 08:01 1234 /tmp/.org.chromium.Chromium.Ab12Cd (deleted)',
      '7f0000600000-7f0000700000 rw-s 00000000 00:05 99 /dev/shm/.org.chromium.Chromium.Zz (deleted)',
      '7f0000800000-7f0000900000 rw-s 00000000 00:01 77 /memfd:shared (deleted)',
      '7f0000a00000-7f0000b00000 r-xp 00000000 08:01 4321 /usr/lib/x86_64-linux-gnu/libc.so.6',
    ].join('\n');
    expect(deletedMappings(maps)).toEqual([{ key: '2049:1234', path: '/tmp/.org.chromium.Chromium.Ab12Cd', bytes: 2 * 1024 * 1024 }]);
  });

  it("turns maps' device into stat's, so an open and mapped file counts once", () => {
    expect(deviceNumber('08:01')).toBe(2049);
    expect(deviceNumber('00:2f')).toBe(47);
    expect(deviceNumber('103:02')).toBe((0x103 << 8) | 2);
  });

  it('names a kind of file by its folder and name without the random ending', () => {
    expect(fileKind('/tmp/.org.chromium.Chromium.Ab12Cd')).toBe('/tmp/.org.chromium.Chromium.*');
    expect(fileKind('/tmp/playwright_chromiumdev_profile-AbCdEf')).toBe('/tmp/playwright_chromiumdev_profile-*');
    expect(fileKind('/tmp/design-screens-x/chats.mjs.vite.log')).toBe('/tmp/design-screens-x/chats.mjs.vite.log');
  });

  it.skipIf(!CAN_LINK)('adds up deleted files by process and kind, each file once', () => {
    const proc = mkdtempSync(join(tmpdir(), 'disk-use-proc-'));
    made.push(proc);
    const files = mkdtempSync(join(tmpdir(), 'disk-use-files-'));
    made.push(files);
    // A pretend process holding a "deleted" file open, as /proc shows it: its fd links to '<path> (deleted)'.
    const held = join(files, 'big (deleted)');
    writeFileSync(held, Buffer.alloc(3 * 1024 * 1024, 1));
    mkdirSync(join(proc, '42', 'fd'), { recursive: true });
    writeFileSync(join(proc, '42', 'comm'), 'chrome\n');
    writeFileSync(join(proc, '42', 'maps'), '7f0000000000-7f0040000000 rw-s 00000000 08:01 555 /tmp/.org.chromium.Chromium.Q1w2E3 (deleted)\n');
    symlinkSync(held, join(proc, '42', 'fd', '7'));
    mkdirSync(join(proc, 'self'), { recursive: true }); // not a process number: ignored
    const groups = heldDeletedFiles(proc);
    // The mapping counts its size (1 GB of address space); the open file counts the space it takes on disk (3 MB).
    expect(groups).toEqual([
      { process: 'chrome', kind: '/tmp/.org.chromium.Chromium.*', files: 1, mb: 1024 },
      { process: 'chrome', kind: join(files, 'big'), files: 1, mb: 3 },
    ]);
  });

  it("says each check's disk, and where it went each time the check took another DISK_TAKEN_MB", () => {
    const readings = [32_000, 31_000, 32_000 - DISK_TAKEN_MB, 32_000 - DISK_TAKEN_MB - 100, 32_000 - 2 * DISK_TAKEN_MB, 2_000];
    let looks = 0;
    let clock = 0;
    const disk = watchDisk({ sample: () => readings.shift(), look: () => [`  look ${++looks}`], every: 0, now: () => (clock += 1000) });
    for (let i = 0; i < 4; i += 1) disk.read();
    const { line, found } = disk.stop(() => 31_900);
    expect(line).toBe('disk free 32000 MB before, lowest 2000 MB, 2000 MB after, 31900 MB once cleared');
    expect(found).toEqual([
      `  at 1 s it had taken ${DISK_TAKEN_MB} MB (${32_000 - DISK_TAKEN_MB} MB free):`, '  look 1',
      `  at 2 s it had taken ${2 * DISK_TAKEN_MB} MB (${32_000 - 2 * DISK_TAKEN_MB} MB free):`, '  look 2',
      '  at 3 s it had taken 30000 MB (2000 MB free):', '  look 3',
    ]);
  });

  it('a check that takes little disk says nothing more than its line', () => {
    const disk = watchDisk({ sample: () => 30_000, look: () => { throw new Error('no look expected'); }, every: 0 });
    disk.read();
    expect(disk.stop(() => 30_000)).toEqual({ line: 'disk free 30000 MB before, lowest 30000 MB, 30000 MB after, 30000 MB once cleared', found: [] });
  });

  it("finds and stops only the processes that carry one check's mark", () => {
    const proc = mkdtempSync(join(tmpdir(), 'disk-use-marks-'));
    made.push(proc);
    const fake = (pid, name, environ) => {
      mkdirSync(join(proc, String(pid)), { recursive: true });
      writeFileSync(join(proc, String(pid), 'comm'), `${name}\n`);
      writeFileSync(join(proc, String(pid), 'environ'), `${environ.join('\0')}\0`);
    };
    fake(101, 'chrome', ['HOME=/root', `${CHECK_MARK}=7-3`, 'PATH=/usr/bin']);
    fake(102, 'node', [`${CHECK_MARK}=7-3`]);
    fake(103, 'chrome', [`${CHECK_MARK}=7-31`]); // another check's mark that starts the same
    fake(104, 'bash', [`X${CHECK_MARK}=7-3`]); // not the same variable
    expect(processesMarked(CHECK_MARK, '7-3', proc)).toEqual([{ pid: 101, name: 'chrome' }, { pid: 102, name: 'node' }]);
    const killed = [];
    const stopped = stopMarked(CHECK_MARK, '7-3', {
      proc, waitMs: 1000, kill: (pid) => { killed.push(pid); rmSync(join(proc, String(pid)), { recursive: true }); },
    });
    expect(killed).toEqual([101, 102]);
    expect(stopped).toEqual([{ pid: 101, name: 'chrome' }, { pid: 102, name: 'node' }]);
    expect(processesMarked(CHECK_MARK, '7-31', proc)).toEqual([{ pid: 103, name: 'chrome' }]);
    expect(processesMarked(CHECK_MARK, '7-3', '/no/such/proc')).toEqual([]);
  });

  it("says what a check left running", () => {
    expect(leftOver([])).toBe('');
    expect(leftOver([{ pid: 1, name: 'chrome' }])).toBe('; stopped 1 process it left running (chrome 1)');
    expect(leftOver([{ pid: 1, name: 'node' }, { pid: 2, name: 'chrome' }, { pid: 3, name: 'chrome' }])).toBe('; stopped 3 processes it left running (chrome 2, node 1)');
  });
});

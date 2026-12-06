import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve, join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync, spawnSync } from 'node:child_process';
import { normalizeClaim, overlaps, withDirectoryLock } from './session.mjs';
import { readLock, releaseLock, takeLock } from './fleet/lib/releaseLock.mjs';
import { SHARED_LOCK } from './ci/switches.mjs';

const tool = fileURLToPath(new URL('./session.mjs', import.meta.url));
const shipTool = fileURLToPath(new URL('./ship.mjs', import.meta.url));
function fixture(t) {
  const base = mkdtempSync(join(tmpdir(), 'app-session-check-'));
  t.after(() => {
    // Delete only the unique temporary tree allocated by this fixture.
    assert.ok(resolve(base).startsWith(resolve(tmpdir()) + '\\') || resolve(base).startsWith(resolve(tmpdir()) + '/'));
    rmSync(base, { recursive: true, force: true });
  });
  const main = join(base, 'main');
  const remote = join(base, 'remote.git');
  mkdirSync(main);
  const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  git(base, 'init', '--bare', remote);
  git(main, 'init', '-b', 'main');
  git(main, 'config', 'user.email', 'session-check@example.invalid');
  git(main, 'config', 'user.name', 'Session check');
  mkdirSync(join(main, 'config'));
  writeFileSync(join(main, 'config/isolation.json'), JSON.stringify({ application: 'wassel-developers' }));
  git(main, 'add', 'config/isolation.json');
  git(main, 'commit', '-m', 'Temporary fixture');
  git(main, 'remote', 'add', 'origin', remote);
  // This push targets only the disposable local bare fixture, never a network remote.
  git(main, 'push', '-u', 'origin', 'main');
  const cli = (cwd, ...args) => {
    const result = spawnSync(process.execPath, [tool, ...args], { cwd, encoding: 'utf8' });
    if (result.error) throw result.error;
    return { code: result.status, output: result.stdout + result.stderr };
  };
  const entries = () => JSON.parse(readFileSync(join(base, 'app-sessions/sessions.json'), 'utf8'));
  const start = (topic, claim, port = 5184) => {
    const result = cli(main, 'start', '--agent', 'codex', '--topic', topic, '--claim', claim, '--port', String(port));
    assert.equal(result.code, 0, result.output);
    return entries().find(e => e.branch.startsWith(`codex/${topic}-`));
  };
  return { base, main, git, cli, entries, start };
}

test('claims normalize Windows paths and reject ambiguous ownership patterns', () => {
  assert.equal(normalizeClaim('src\\pages\\Records/'), 'src/pages/Records');
  assert.ok(overlaps('src/pages', 'SRC/pages/Records.tsx'));
  assert.ok(!overlaps('src/page', 'src/pages'));
  for (const value of ['', '../x', 'src/../x', '/src', 'C:/src', 'src/*', 'src//x']) assert.throws(() => normalizeClaim(value));
});

test('directory locks exclude a second owner and survive failed acquisition', t => {
  const base = mkdtempSync(join(tmpdir(), 'app-session-lock-check-'));
  t.after(() => rmSync(base, { recursive: true }));
  const lock = join(base, '.lock');
  withDirectoryLock(lock, () => {
    writeFileSync(join(lock, 'owner'), 'first');
    assert.throws(() => withDirectoryLock(lock, () => assert.fail('second owner entered')), /Lock held/);
    assert.equal(readFileSync(join(lock, 'owner'), 'utf8'), 'first');
  });
  assert.equal(existsSync(lock), false);
  assert.throws(() => withDirectoryLock(lock, () => { throw new Error('action failed'); }), /action failed/);
  assert.equal(existsSync(lock), false);
});

test('start creates a sibling worktree at fresh origin/main without editing main', t => {
  const f = fixture(t);
  const entry = f.start('filter', 'src/filter.ts');
  assert.equal(f.git(entry.worktree, 'rev-parse', 'HEAD'), f.git(f.main, 'rev-parse', 'origin/main'));
  assert.equal(f.git(f.main, 'status', '--short'), '');
  assert.equal(f.git(f.main, 'branch', '--show-current'), 'main');
  assert.equal(f.git(entry.worktree, 'branch', '--show-current'), entry.branch);
  assert.equal(resolve(entry.worktree).startsWith(resolve(f.main)), false);
  assert.equal(existsSync(join(entry.worktree, '.env.local')), false);
});

test('overlapping file claims and reserved ports are rejected before creating another worktree', t => {
  const f = fixture(t);
  f.start('filter', 'src/pages', 5184);
  const overlap = f.cli(f.main, 'start', '--agent', 'claude', '--topic', 'other', '--claim', 'src/pages/Records.tsx', '--port', '5185');
  assert.equal(overlap.code, 1);
  assert.match(overlap.output, /overlaps/);
  const port = f.cli(f.main, 'start', '--agent', 'claude', '--topic', 'other', '--claim', 'api/example.ts', '--port', '5184');
  assert.equal(port.code, 1);
  assert.match(port.output, /Port 5184 reserved/);
  assert.equal(f.entries().length, 1);
  assert.equal(f.git(f.main, 'worktree', 'list', '--porcelain').split('worktree ').length - 1, 2);
});

test('unclaim releases only exact owned claims and preserves other reservations and handoff', t => {
  const f = fixture(t);
  const first = f.start('marketing', 'database/public/files');
  assert.equal(f.cli(first.worktree, 'claim', '--claim', 'database/public/files/triggers/instagram_guard').code, 0);
  assert.equal(f.cli(first.worktree, 'status', '--status', 'handoff').code, 0);
  const before = JSON.stringify(f.entries());
  assert.equal(f.cli(first.worktree, 'unclaim', '--claim', 'database/public/files/triggers/enrichment').code, 1);
  assert.equal(JSON.stringify(f.entries()), before);
  assert.equal(f.cli(first.worktree, 'unclaim', '--claim', 'DATABASE/public/files', '--note', 'Release table reservation for upload-trigger owner').code, 0);
  const current = f.entries()[0];
  assert.deepEqual(current.claims, ['database/public/files/triggers/instagram_guard']);
  assert.equal(current.status, 'handoff');
  assert.equal(current.port, 5184);
  assert.ok(current.history.length > 0);
  f.start('enrichment', 'database/public/files/triggers/enrichment', 5185);
  assert.equal(f.cli(first.worktree, 'unclaim', '--claim', 'database/public/files/triggers/enrichment').code, 1);
  assert.equal(f.cli(first.worktree, 'unclaim', '--claim', 'database/public/files/triggers/instagram_guard').code, 1);
  assert.equal(f.cli(f.main, 'unclaim', '--claim', 'database/public/files/triggers/instagram_guard').code, 1);
});

test('handoff retains ownership and complete releases the claims and port', t => {
  const f = fixture(t);
  const first = f.start('filter', 'src/filter.ts');
  assert.equal(f.cli(first.worktree, 'status', '--status', 'handoff', '--note', 'Local WIP; no migrations.').code, 0);
  assert.equal(f.cli(f.main, 'start', '--agent', 'claude', '--topic', 'next', '--claim', 'src/filter.ts', '--port', '5185').code, 1);
  assert.equal(f.cli(first.worktree, 'status', '--status', 'complete').code, 0);
  assert.ok(f.entries()[0].history.some(e => e.note === 'Local WIP; no migrations.'));
  f.start('next', 'src/filter.ts');
  assert.equal(f.entries().length, 2);
});

test('release lock rejects competing acquisition and wrong owner/token', t => {
  const f = fixture(t);
  const first = f.start('filter', 'src/filter.ts');
  const other = f.start('api', 'api/example.ts', 5185);
  const result = f.cli(first.worktree, 'lock', '--shared', 'yes', '--note', 'Temporary fixture release');
  assert.equal(result.code, 0, result.output);
  const token = result.output.match(/Token: ([a-f0-9-]+)/)[1];
  assert.equal(f.cli(other.worktree, 'lock').code, 1);
  assert.equal(f.cli(other.worktree, 'unlock', '--token', token).code, 1);
  assert.equal(f.cli(first.worktree, 'unlock', '--token', 'wrong').code, 1);
  assert.equal(f.cli(first.worktree, 'status', '--status', 'complete').code, 1);
  assert.equal(existsSync(join(f.base, 'app-sessions/.release.lock')), true);
  // The lock is also the shared branch every computer and Google Cloud see.
  assert.equal(readLock(f.main, 'test').holder.branch, first.branch);
  assert.match(f.cli(other.worktree, 'list').output, /Shared release lock \(test\): held by codex\/filter-/);
  assert.equal(f.cli(first.worktree, 'unlock', '--token', token).code, 0);
  assert.equal(existsSync(join(f.base, 'app-sessions/.release.lock')), false);
  assert.equal(readLock(f.main, 'test'), null);

  // A shared lock that is gone (or someone else's) leaves no stuck copy on this computer.
  const again = f.cli(first.worktree, 'lock', '--shared', 'yes');
  assert.equal(again.code, 0, again.output);
  const second = again.output.match(/Token: ([a-f0-9-]+)/)[1];
  f.git(f.main, 'push', '-q', 'origin', '--delete', 'refs/heads/db-release/test');
  takeLock(f.main, { company: 'test', note: 'Someone else, later', holder: { branch: 'codex/elsewhere' } });
  const unlocked = f.cli(first.worktree, 'unlock', '--token', second);
  assert.equal(unlocked.code, 0, unlocked.output);
  assert.match(unlocked.output, /no longer this session's .*only this computer's copy is removed/);
  assert.equal(existsSync(join(f.base, 'app-sessions/.release.lock')), false);
  assert.equal(readLock(f.main, 'test').holder.branch, 'codex/elsewhere');
});

test('the default release lock is this computer\'s alone while SHARED_LOCK is off', t => {
  if (SHARED_LOCK) { t.skip('SHARED_LOCK is on: every lock is shared (the test above).'); return; }
  const f = fixture(t);
  const first = f.start('filter', 'src/filter.ts');
  const other = f.start('api', 'api/example.ts', 5185);
  const result = f.cli(first.worktree, 'lock', '--note', 'Local fixture release');
  assert.equal(result.code, 0, result.output);
  assert.match(result.output, /^Release lock acquired\. Token: /m);
  const token = result.output.match(/Token: ([a-f0-9-]+)/)[1];
  // Nothing on GitHub: no shared branch, and the owner file names none.
  assert.equal(readLock(f.main, 'test'), null);
  assert.equal(JSON.parse(readFileSync(join(f.base, 'app-sessions/.release.lock/owner.json'), 'utf8')).shared, undefined);
  assert.equal(f.cli(other.worktree, 'lock').code, 1);
  assert.equal(f.cli(other.worktree, 'lock', '--shared', 'yes').code, 1);
  assert.equal(f.cli(first.worktree, 'lock', '--shared', 'no').code, 1);
  assert.equal(f.cli(first.worktree, 'unlock', '--token', token).code, 0);
  assert.equal(existsSync(join(f.base, 'app-sessions/.release.lock')), false);
});

test('a release lock held on another computer refuses the shared lock here (and ship, once SHARED_LOCK is on)', t => {
  const f = fixture(t);
  const entry = f.start('filter', 'src/filter.ts');
  // "Another computer": the shared branch exists, this computer has no lock folder.
  const elsewhere = takeLock(f.main, { company: 'test', note: 'Release from the other computer', holder: { branch: 'codex/elsewhere' } });
  const result = f.cli(entry.worktree, 'lock', '--shared', 'yes');
  assert.equal(result.code, 1);
  assert.match(result.output, /held by codex\/elsewhere/);
  assert.equal(existsSync(join(f.base, 'app-sessions/.release.lock')), false);
  if (SHARED_LOCK) {
    writeFileSync(join(entry.worktree, 'src.txt'), 'change\n');
    f.git(entry.worktree, 'add', 'src.txt');
    f.git(entry.worktree, 'commit', '-m', 'Fixture change');
    const shipped = spawnSync(process.execPath, [shipTool, '--no-wait', '--local'], { cwd: entry.worktree, encoding: 'utf8' });
    assert.equal(shipped.status, 1);
    assert.match(shipped.stdout + shipped.stderr, /release lock is held by codex\/elsewhere/);
  }
  releaseLock(f.main, { company: 'test', token: elsewhere.token });
  const taken = f.cli(entry.worktree, 'lock', '--shared', 'yes');
  assert.equal(taken.code, 0, taken.output);
});

test('successor branch registration transfers claims without rewriting an existing branch', t => {
  const f = fixture(t);
  const first = f.start('filter', 'src/filter.ts');
  const original = f.git(first.worktree, 'rev-parse', 'HEAD');
  f.git(first.worktree, 'switch', '-c', 'codex/filter-sync-fixture');
  const result = f.cli(first.worktree, 'register', '--note', 'Successor');
  assert.equal(result.code, 0, result.output);
  const entries = f.entries();
  assert.equal(entries.find(e => e.branch === first.branch).status, 'complete');
  const next = entries.find(e => e.branch === 'codex/filter-sync-fixture');
  assert.deepEqual(next.claims, ['src/filter.ts']);
  assert.equal(next.port, 5184);
  assert.equal(f.git(f.main, 'rev-parse', first.branch), original);
});

test('the tool works through a junction to the tool or the worktree', t => {
  const f = fixture(t);
  const entry = f.start('filter', 'src/filter.ts');
  const scripts = join(f.base, 'scripts-link');
  symlinkSync(dirname(tool), scripts, 'junction');
  const listed = spawnSync(process.execPath, [join(scripts, 'session.mjs'), 'list'], { cwd: f.main, encoding: 'utf8' });
  assert.equal(listed.status, 0, listed.stderr);
  assert.match(listed.stdout, /codex\/filter-/);
  const worktree = join(f.base, 'worktree-link');
  symlinkSync(entry.worktree, worktree, 'junction');
  const result = f.cli(worktree, 'status', '--note', 'Updated through a junction');
  assert.equal(result.code, 0, result.output);
  assert.equal(f.entries()[0].note, 'Updated through a junction');
});

test('ship refuses migrations and a held release lock, and pushes checked work', t => {
  const f = fixture(t);
  const entry = f.start('filter', 'src/filter.ts');
  const ship = (...args) => {
    const result = spawnSync(process.execPath, [shipTool, ...args], { cwd: entry.worktree, encoding: 'utf8' });
    return { code: result.status, output: result.stdout + result.stderr };
  };
  const commit = (path, message) => {
    mkdirSync(dirname(join(entry.worktree, path)), { recursive: true });
    writeFileSync(join(entry.worktree, path), `${message}\n`);
    f.git(entry.worktree, 'add', path);
    f.git(entry.worktree, 'commit', '-m', message);
  };
  const stamp = () => {
    mkdirSync(join(entry.worktree, 'node_modules/.cache'), { recursive: true });
    writeFileSync(join(entry.worktree, 'node_modules/.cache/verify-pass.json'), JSON.stringify({ head: f.git(entry.worktree, 'rev-parse', 'HEAD'), clean: true }));
  };
  const remoteMain = () => f.git(f.main, 'ls-remote', 'origin', 'main').split('\t')[0];
  const before = remoteMain();

  commit('supabase/migrations/20261008000000_fixture.sql', 'Fixture migration');
  stamp();
  let result = ship('--no-wait');
  assert.equal(result.code, 1);
  assert.match(result.output, /locked migration release/);
  assert.equal(remoteMain(), before);
  f.git(entry.worktree, 'reset', '--hard', before);

  commit('src/filter.ts', 'Fixture change');
  stamp();
  const lock = join(f.base, 'app-sessions/.release.lock');
  mkdirSync(lock);
  writeFileSync(join(lock, 'owner.json'), JSON.stringify({ branch: 'codex/other' }));
  result = ship('--no-wait');
  assert.equal(result.code, 1);
  assert.match(result.output, /release is in progress/);
  assert.equal(remoteMain(), before);
  rmSync(lock, { recursive: true });

  // With --cloud ship waits for the checks in Google Cloud on this exact commit; without a result (here: no GitHub at
  // all) nothing reaches main.
  result = ship('--no-wait', '--cloud');
  assert.equal(result.code, 1);
  assert.match(result.output, /not a GitHub repository/);
  assert.equal(remoteMain(), before);

  result = ship('--no-wait', '--local');
  assert.equal(result.code, 0, result.output);
  assert.match(result.output, /skipping/);
  assert.equal(remoteMain(), f.git(entry.worktree, 'rev-parse', 'HEAD'));
  assert.match(f.entries()[0].note, /Pushed .* via scripts\/ship\.mjs \(checks on this computer \(verify\.mjs\); no migrations\)/);
  result = ship('--no-wait', '--local');
  assert.equal(result.code, 1);
  assert.match(result.output, /Nothing to ship/);
});

test('main checkout cannot register, claim, or acquire a shipping lock', t => {
  const f = fixture(t);
  for (const args of [['register', '--claim', 'src/file.ts'], ['claim', '--claim', 'src/file.ts'], ['lock']]) {
    assert.equal(f.cli(f.main, ...args).code, 1);
  }
});

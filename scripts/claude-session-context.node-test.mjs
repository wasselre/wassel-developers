import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runHook, validOrigin, issueNumbers } from './claude-session-context.mjs';

const script = fileURLToPath(new URL('./claude-session-context.mjs', import.meta.url));
const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' }, stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const context = result => result?.hookSpecificOutput?.additionalContext || '';
function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'wassel hook space '));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  git(root, 'init', '-b', 'main'); git(root, 'config', 'user.name', 'Synthetic test'); git(root, 'config', 'user.email', 'test@example.invalid');
  for (const [path, value] of Object.entries({
    'config/isolation.json': JSON.stringify({ application: 'wassel-developers' }),
    '.claude/session-context.json': JSON.stringify({ repository: 'wasselre/wassel-developers', baseBranch: 'main', refreshSeconds: 300, trackerIssues: [10] }),
    'CLAUDE.md': '# Entry\n', 'AGENTS.md': '# All rules\n', 'README.md': '# Readme\n',
    'docs/session-process.md': '# Process\n', 'docs/design-standard.md': '# Complete standard\n' + 'Rule\n'.repeat(4000),
  })) {
    mkdirSync(resolve(root, path, '..'), { recursive: true }); writeFileSync(join(root, path), value);
  }
  git(root, 'add', '.'); git(root, 'commit', '-m', 'Synthetic baseline');
  git(root, 'remote', 'add', 'origin', 'https://github.com/wasselre/wassel-developers.git');
  git(root, 'update-ref', 'refs/remotes/origin/main', 'HEAD'); git(root, 'switch', '-c', 'codex/test-hook');
  const calls = []; let offline = false, noGh = false;
  let issues = [
    { number: 10, title: 'Tracker', body: 'Read the handoffs.', updatedAt: '2026-11-23T00:00:00Z', state: 'OPEN' },
    { number: 11, title: 'Task', body: 'Branch codex/test-hook\nNext: verify the complete journey.', updatedAt: '2026-11-23T00:00:00Z', state: 'OPEN' },
  ];
  const run = (binary, args, options) => {
    calls.push({ binary, args, input: options.input });
    if (binary === 'git' && args.includes('fetch')) { if (offline) throw new Error('private credentials must never echo'); return ''; }
    if (binary === 'gh') {
      if (noGh || offline) throw new Error('secret-token-sentinel');
      const repository = { issues: { nodes: issues.filter(i => i.state === 'OPEN') } };
      for (const i of issues) repository['selected' + i.number] = i;
      return JSON.stringify({ data: { repository } });
    }
    return execFileSync(binary, args, { ...options, encoding: 'utf8', env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' }, stdio: ['pipe', 'pipe', 'pipe'] }).trim();
  };
  const invoke = (extra = {}, now = 1800000000000) => runHook({ hook_event_name: 'SessionStart', session_id: 'one', source: 'startup', cwd: root, ...extra }, { run, now });
  return { root, calls, run, invoke, setOffline: value => { offline = value; }, setNoGh: value => { noGh = value; }, setIssues: value => { issues = value; } };
}
function snapshot(root) {
  return {
    head: git(root, 'rev-parse', 'HEAD'), branch: git(root, 'branch', '--show-current'), status: git(root, 'status', '--porcelain'), diff: git(root, 'diff', 'HEAD'),
    index: readFileSync(resolve(root, git(root, 'rev-parse', '--git-path', 'index'))).toString('hex'),
    standard: readFileSync(join(root, 'docs/design-standard.md'), 'utf8'),
  };
}
test('origin identity rejects lookalikes, credentials and other projects', () => {
  for (const url of ['https://github.com/wasselre/wassel-developers.git', 'git@github.com:wasselre/wassel-developers.git', 'ssh://git@github.com/wasselre/wassel-developers.git']) assert.equal(validOrigin(url), true);
  for (const url of ['https://github.com.evil/wasselre/wassel-developers', 'https://token@github.com/wasselre/wassel-developers', '/tmp/repo', 'https://github.com/wasselre/another-project.git']) assert.equal(validOrigin(url), false);
});
test('only numeric task selectors, never shell text, enter the fixed issue query', () => {
  assert.deepEqual(issueNumbers('issue #7 and #8; https://github.com/wasselre/wassel-developers/issues/9'), [7, 8, 9]);
  assert.deepEqual(issueNumbers('https://github.com/other/project/issues/99 $(touch /tmp/no)'), []);
});
test('startup loads complete rule snapshots and branch handoff without changing source or index', t => {
  const f = fixture(t); writeFileSync(join(f.root, 'README.md'), '# My unfinished work\n'); git(f.root, 'add', 'README.md'); writeFileSync(join(f.root, 'AGENTS.md'), '# Unstaged rules\n');
  const before = snapshot(f.root); const result = f.invoke(); assert.deepEqual(snapshot(f.root), before);
  const text = context(result); assert.match(text, /local changes: YES/); assert.match(text, /Current branch\/requested issue handoff/); assert.match(text, /#11 Task/); assert.match(text, /Full issue:/);
  const path = text.split('\n').find(v => v.startsWith('docs/design-standard.md: ')).slice('docs/design-standard.md: '.length);
  assert.equal(readFileSync(path, 'utf8'), '# Complete standard\n' + 'Rule\n'.repeat(4000)); assert.ok(text.length <= 9500);
  assert.deepEqual(f.calls.find(v => v.args.includes('fetch')).args, ['-c', 'gc.auto=0', 'fetch', '--no-tags', '--no-recurse-submodules', '--no-write-fetch-head', 'origin', 'refs/heads/main:refs/remotes/origin/main']);
});
test('nested cwd and linked worktrees use their own Git metadata', t => {
  const f = fixture(t);
  assert.ok(context(f.invoke({ cwd: join(f.root, 'docs') })).includes(join(f.root, '.git', 'wassel-session-context')));
  const linked = f.root + '-linked'; t.after(() => rmSync(linked, { recursive: true, force: true }));
  git(f.root, 'worktree', 'add', '-b', 'codex/linked', linked, 'HEAD');
  const result = context(f.invoke({ cwd: linked, session_id: 'linked' }));
  const privatePath = resolve(linked, git(linked, 'rev-parse', '--git-path', 'wassel-session-context'));
  assert.ok(result.includes(privatePath)); assert.notEqual(privatePath, join(f.root, '.git', 'wassel-session-context'));
});
test('resume, clear, compact and another session always receive context', t => {
  const f = fixture(t);
  for (const source of ['startup', 'resume', 'clear', 'compact', 'fork']) assert.match(context(f.invoke({ source })), /Main rules snapshot/);
  assert.ok(f.invoke({ session_id: 'two' }));
});
test('prompt freshness is throttled and unchanged refreshes stay quiet', t => {
  const f = fixture(t); const time = 1800000000000; f.invoke({}, time);
  assert.equal(f.invoke({ hook_event_name: 'UserPromptSubmit', prompt: 'continue' }, time + 1000), null);
  assert.equal(f.calls.filter(c => c.binary === 'gh').length, 1);
  assert.equal(f.invoke({ hook_event_name: 'UserPromptSubmit', prompt: 'continue' }, time + 300001), null);
  assert.equal(f.calls.filter(c => c.binary === 'gh').length, 2);
});
test('newly requested closed issue is fetched within throttle without fetching main', t => {
  const f = fixture(t); const time = 1800000000000; f.invoke({}, time);
  f.setIssues([{ number: 77, title: 'Closed task', body: 'Finish requested followup.', state: 'CLOSED', updatedAt: '2026-11-23T01:00:00Z' }]);
  const result = context(f.invoke({ hook_event_name: 'UserPromptSubmit', prompt: 'Continue issue #77. private-prompt-sentinel' }, time + 1000));
  assert.match(result, /#77 Closed task \[CLOSED\]/); assert.equal(f.calls.filter(c => c.args.includes('fetch')).length, 1);
  assert.match(f.calls.filter(c => c.binary === 'gh').at(-1).input, /selected77/);
  assert.ok(!JSON.stringify(f.calls).includes('private-prompt-sentinel'));
});
test('explicit task choice outranks three earlier branch matches and tracker', t => {
  const f = fixture(t);
  f.setIssues([10, 11, 12, 77].map(number => ({ number, title: 'Task ' + number, body: 'codex/test-hook\nComplete handoff for ' + number, state: 'OPEN', updatedAt: '2026-11-23' })));
  f.invoke();
  const result = f.invoke({ hook_event_name: 'UserPromptSubmit', prompt: 'issue #77' }, 1800000001000);
  assert.equal(result.hookSpecificOutput.hookEventName, 'UserPromptSubmit');
  assert.equal(Object.hasOwn(result, 'additionalContext'), false);
  assert.match(context(result), /#77 Task 77 \[OPEN\]/);
  assert.match(context(result), /Continuation tracker #10/);
  const firstSelected = context(result).indexOf('#77 Task 77');
  assert.ok(firstSelected < context(result).indexOf('#11 Task 11'));
});
test('a fresh offline session reuses same-worktree cached issues with stale warning', t => {
  const f = fixture(t); f.invoke(); f.setOffline(true);
  const text = context(f.invoke({ session_id: 'brand-new-offline', source: 'startup' }, 1800000300001));
  assert.match(text, /#11 Task/); assert.match(text, /Continuation tracker #10/); assert.match(text, /Cached handoffs may be stale/);
});
test('unavailable explicit issue is reported rather than silently substituted', t => {
  const f = fixture(t); f.invoke();
  const text = context(f.invoke({ hook_event_name: 'UserPromptSubmit', prompt: 'issue #404' }, 1800000001000));
  assert.match(text, /Requested issue #404 was not found or is unavailable/);
  assert.ok(!text.includes('#11 Task [OPEN]'));
});
test('a similarly named branch does not select another task', t => {
  const f = fixture(t);
  f.setIssues([{ number: 77, title: 'Other task', body: 'Branch codex/test-hook-extra', state: 'OPEN', updatedAt: '2026-11-23' }]);
  assert.match(context(f.invoke()), /No unique task handoff matched/);
});
test('updated upstream rules are reported and cached without replacing local rules', t => {
  const f = fixture(t); f.invoke(); const oldHead = git(f.root, 'rev-parse', 'HEAD');
  writeFileSync(join(f.root, 'AGENTS.md'), '# Updated upstream\n'); git(f.root, 'add', 'AGENTS.md'); git(f.root, 'commit', '-m', 'New rules');
  const next = git(f.root, 'rev-parse', 'HEAD'); git(f.root, 'update-ref', 'refs/remotes/origin/main', next); git(f.root, 'reset', '--hard', oldHead); // fixture only
  const before = snapshot(f.root); const text = context(f.invoke({ hook_event_name: 'UserPromptSubmit' }, 1800000300001));
  assert.match(text, /DIFFERS from this checkout/); assert.ok(text.includes(next)); assert.deepEqual(snapshot(f.root), before);
});
test('offline refresh uses cached context with explicit warnings and no secret echo', t => {
  const f = fixture(t); f.invoke(); f.setOffline(true);
  const text = context(f.invoke({ source: 'resume' }, 1800000300001));
  assert.match(text, /NOT verified/); assert.match(text, /Cached handoffs may be stale/); assert.match(text, /#11 Task/);
  assert.ok(!text.includes('secret-token-sentinel')); assert.ok(!text.includes('private credentials'));
});
test('missing gh preserves rule loading and explains one-time authentication', t => {
  const f = fixture(t); f.setNoGh(true); const text = context(f.invoke());
  assert.match(text, /gh installation or authentication/); assert.match(text, /docs\/design-standard.md:/);
});
test('foreign repository or remote performs no network operation', t => {
  const f = fixture(t); git(f.root, 'remote', 'set-url', 'origin', 'https://github.com/wasselre/another-project.git');
  assert.match(context(f.invoke()), /not the verified/); assert.equal(f.calls.some(v => v.binary === 'gh' || v.args.includes('fetch')), false);
  writeFileSync(join(f.root, 'config/isolation.json'), '{"application":"another-app"}'); assert.equal(f.invoke(), null);
});
test('invalid shared config and unsupported lifecycle do not refresh', t => {
  const f = fixture(t); assert.equal(f.invoke({ hook_event_name: 'Stop' }), null);
  writeFileSync(join(f.root, '.claude/session-context.json'), '{"repository":"other/project","baseBranch":"main"}');
  assert.match(context(f.invoke()), /invalid or missing/); assert.equal(f.calls.some(v => v.binary === 'gh' || v.args.includes('fetch')), false);
});
test('large context stays bounded and retains warnings and complete cached issue', t => {
  const f = fixture(t);
  f.setIssues(Array.from({ length: 30 }, (_, i) => ({ number: i + 1, title: 'Task '.repeat(30), body: 'codex/test-hook\n' + 'Detail '.repeat(2000), state: 'OPEN', updatedAt: '2026-11-23' })));
  f.invoke(); f.setOffline(true); const text = context(f.invoke({ source: 'resume' }));
  assert.ok(text.length <= 9500); assert.match(text, /LIMITATION: GitHub main refresh failed/);
  const path = text.split('\n').find(v => v.startsWith('Full issue: ')).slice(12);
  assert.ok(readFileSync(path, 'utf8').includes('Detail '.repeat(2000)));
});
test('complete cached issue bodies longer than twenty thousand characters survive', t => {
  const f = fixture(t); const body = 'codex/test-hook\n' + 'Long detail '.repeat(4000);
  f.setIssues([{ number: 11, title: 'Long issue', body, state: 'OPEN', updatedAt: '2026-11-23' }]);
  const text = context(f.invoke());
  const path = text.split('\n').find(v => v.startsWith('Full issue: ')).slice(12);
  assert.ok(readFileSync(path, 'utf8').includes(body)); assert.ok(text.length <= 9500);
});
test('malformed and oversized CLI input produce bounded nonsecret diagnostics', () => {
  for (const input of ['not-json private-input-sentinel', 'x'.repeat(270000)]) {
    const result = spawnSync(process.execPath, [script], { input, encoding: 'utf8' });
    assert.equal(result.status, 0); assert.ok(result.stdout.length < 500); assert.ok(!result.stdout.includes('private-input-sentinel'));
    assert.match(JSON.parse(result.stdout).systemMessage, /unverified/);
  }
});
test('shared settings wire both lifecycle hooks to the portable script', () => {
  const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
  const settings = JSON.parse(readFileSync(join(root, '.claude/settings.json'), 'utf8'));
  assert.equal(settings.hooks.SessionStart[0].matcher, 'startup|resume|clear|compact|fork');
  for (const event of ['SessionStart', 'UserPromptSubmit']) {
    const hook = settings.hooks[event][0].hooks[0];
    assert.equal(hook.type, 'command'); assert.ok(hook.command.includes('$' + '{CLAUDE_PROJECT_DIR}'));
    assert.ok(hook.timeout > 18); assert.ok(hook.timeout <= 30);
  }
});

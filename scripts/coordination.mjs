import { execFileSync } from 'node:child_process';
import { readFileSync, mkdirSync, writeFileSync, unlinkSync } from 'node:fs';
import { randomUUID, createHash } from 'node:crypto';

const config = JSON.parse(readFileSync('config/engineering.json', 'utf8'));
const repo = config.repository;
const command = process.argv[2] ?? 'status';
const branch = execFileSync('git', ['branch', '--show-current'], { encoding: 'utf8' }).trim();
const args = process.argv.slice(3);
const values = name => args.filter(a => a.startsWith(`--${name}=`)).map(a => a.slice(name.length + 3));
const hash = value => createHash('sha256').update(value).digest('hex');
const cache = 'node_modules/.cache/coordination';
mkdirSync(cache, { recursive: true });
function api(path, method = 'GET', body) {
  const file = `${cache}/${randomUUID()}.json`;
  const cli = ['api', `repos/${repo}/${path}`, '--method', method];
  if (body) { writeFileSync(file, JSON.stringify(body)); cli.push('--input', file); }
  try { return JSON.parse(execFileSync('gh', cli, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })); }
  finally { if (body) unlinkSync(file); }
}
function snapshot() {
  let ref;
  try { ref = api('git/ref/heads/coordination'); }
  catch { return null; }
  const commit = api(`git/commits/${ref.object.sha}`);
  const content = api('contents/coordination/claims.json?ref=coordination');
  return { sha: ref.object.sha, tree: commit.tree.sha, state: JSON.parse(Buffer.from(content.content, 'base64').toString('utf8')) };
}
const overlaps = (a, b) => a === b || a.startsWith(`${b}/`) || b.startsWith(`${a}/`);
function mutate(state) {
  const owner = state.claims.find(c => c.branch === branch);
  if (command === 'claim') {
    if (!branch || branch === 'main') throw new Error('Use an owned feature branch');
    const paths = values('claim').map(p => p.replaceAll('\\', '/').replace(/\/$/, '').toLowerCase());
    if (!paths.length || paths.some(p => !p || p.startsWith('/') || p.includes(':') || p.split('/').some(v => !v || v === '..' || v === '.') || /[\r\n*?]/.test(p))) throw new Error('Supply safe relative --claim=<path> arguments');
    for (const other of state.claims.filter(c => c.branch !== branch && c.status !== 'complete')) {
      if (paths.some(p => other.paths.some(q => overlaps(p, q)))) throw new Error(`Overlapping ownership: ${other.branch}`);
    }
    const entry = { branch, owner: execFileSync('gh', ['api', 'user', '--jq', '.login'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim(), paths: [...new Set([...(owner?.paths ?? []), ...paths])], status: 'active', updatedAt: new Date().toISOString() };
    if (owner) Object.assign(owner, entry); else state.claims.push(entry);
  } else if (command === 'handoff' || command === 'complete') {
    if (!owner) throw new Error('Register ownership first');
    if (command === 'complete' && state.release?.branch === branch) throw new Error('Unlock the release after live verification first');
    owner.status = command; owner.updatedAt = new Date().toISOString(); owner.note = values('note')[0] ?? '';
  } else if (command === 'lock') {
    if (state.release) throw new Error(`Release held by ${state.release.branch}; no automatic stale takeover`);
    if (!owner || owner.status !== 'active') throw new Error('Register active ownership first');
    const token = randomUUID();
    writeFileSync(`${cache}/release-owner.json`, JSON.stringify({ branch, token }));
    state.release = { branch, tokenHash: hash(token), note: values('note')[0] ?? '', startedAt: new Date().toISOString() };
  } else if (command === 'unlock') {
    const local = JSON.parse(readFileSync(`${cache}/release-owner.json`, 'utf8'));
    if (!state.release || state.release.branch !== branch || local.branch !== branch || state.release.tokenHash !== hash(local.token)) throw new Error('Only the owning checkout may unlock');
    state.release = null;
  } else if (command !== 'init') throw new Error('Use status, init, claim, handoff, complete, lock or unlock');
  state.updatedAt = new Date().toISOString();
  return state;
}
if (command === 'status') {
  const current = snapshot();
  console.log(JSON.stringify(current?.state ?? { initialized: false, repository: repo }, null, 2));
} else {
  let done = false;
  for (let attempt = 0; attempt < 3 && !done; attempt++) {
    const current = snapshot();
    if (!current && command !== 'init') throw new Error('Run init once before claiming');
    const parent = current ?? (() => {
      const ref = api('git/ref/heads/main'); const commit = api(`git/commits/${ref.object.sha}`);
      return { sha: ref.object.sha, tree: commit.tree.sha, state: { repository: repo, claims: [], release: null } };
    })();
    const state = mutate(parent.state);
    const blob = api('git/blobs', 'POST', { content: JSON.stringify(state, null, 2) + '\n', encoding: 'utf-8' });
    const tree = api('git/trees', 'POST', { base_tree: parent.tree, tree: [{ path: 'coordination/claims.json', mode: '100644', type: 'blob', sha: blob.sha }] });
    const commit = api('git/commits', 'POST', { message: `coordination: ${command} ${branch}`, tree: tree.sha, parents: [parent.sha] });
    try {
      if (current) api('git/refs/heads/coordination', 'PATCH', { sha: commit.sha, force: false });
      else api('git/refs', 'POST', { ref: 'refs/heads/coordination', sha: commit.sha });
      done = true;
      console.log(JSON.stringify({ repository: repo, command, branch, coordinationSha: commit.sha, updatedAt: state.updatedAt }));
    } catch { if (attempt === 2) throw new Error('Concurrent update or unavailable write access; inspect status and retry. No force update used.'); }
  }
}

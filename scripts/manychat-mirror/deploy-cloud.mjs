import { mkdtempSync, mkdirSync, copyFileSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync, spawnSync } from 'node:child_process';
const root = fileURLToPath(new URL('../../', import.meta.url));
const config = JSON.parse(readFileSync(join(root, 'config/manychat-collector.json'), 'utf8'));
if (config.cloudApp !== 'alkhoyool-manychat-sync' || config.supabaseProjectRef !== 'bcarvwvdwybriatohjoz' || !config.collectorEnabled) throw new Error('Independent collector binding mismatch.');
if (execFileSync('git', ['status', '--porcelain'], { cwd: root, encoding: 'utf8' }).trim()) throw new Error('Commit reviewed collector before deployment.');
const stage = mkdtempSync(join(tmpdir(), 'alkhoyool-manychat-sync-build-'));
const files = ['package.json', 'package-lock.json', 'config/isolation.json', 'config/manychat-collector.json',
  'scripts/_lib/serviceClient.mjs', 'scripts/manychat-replies/browser.mjs', 'infra/manychat-collector/Dockerfile',
  ...['cloud-worker', 'cloud-runner', 'cloud-store', 'cloud-retry', 'normal-reply', 'transport', 'collector', 'extract', 'publish', 'transport-archive', 'archive']
    .map(name => 'scripts/manychat-mirror/' + name + '.mjs')];
for (const file of files) { const destination = join(stage, file); mkdirSync(dirname(destination), { recursive: true }); copyFileSync(join(root, file), destination); }
copyFileSync(join(root, 'infra/manychat-collector/fly.toml'), join(stage, 'fly.toml'));
const sha = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
writeFileSync(join(stage, 'release.json'), JSON.stringify({ application: 'alkhoyool-os', sha }));
console.log(JSON.stringify({ application: 'alkhoyool-os', app: config.cloudApp, sha, stagedFiles: files.length }));
const result = spawnSync('fly', ['deploy', stage, '--config', join(stage, 'fly.toml'), '--remote-only', '--ha=false', '--yes'], { cwd: root, stdio: 'inherit' });
if (result.error) throw new Error('Fly executable unavailable.');
process.exitCode = result.status ?? 1;

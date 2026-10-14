import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

// No environment loading, installs, hooks, network, migrations or file writes.
const root = fileURLToPath(new URL('../', import.meta.url));
const config = JSON.parse(readFileSync(new URL('../config/engineering.json', import.meta.url), 'utf8'));
const major = Number(process.versions.node.split('.')[0]);
if (!config.supportedNodeMajors.includes(major)) throw new Error(`Use Node ${config.supportedNodeMajors.join(' or ')}.`);
const git = (...args) => execFileSync('git', ['--no-optional-locks', ...args], { cwd: root, encoding: 'utf8' }).trim();
const origin = git('config', '--get', 'remote.origin.url');
if (!origin.replace(/\.git$/, '').endsWith(config.repository)) throw new Error('Repository identity differs from the engineering binding.');
console.log(JSON.stringify({ application: config.application, repository: config.repository,
  head: git('rev-parse', 'HEAD'), branch: git('branch', '--show-current'), node: major,
  dependenciesInstalled: existsSync(new URL('../node_modules/', import.meta.url)),
  rootLockfile: existsSync(new URL('../package-lock.json', import.meta.url)),
  development: config.defaultDevelopment,
  productionBindingsAreNotDevelopmentCredentials: true }, null, 2));

#!/usr/bin/env node
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseCatalog, parsePageGrants, parseRoutes, WORKSPACE_SLOTS } from './check-access.mjs';

export const NON_CAPABILITY_CONFIGS = new Set([
  'api-isolation-inventory.json',
  'auth-settings.json',
  'builders.json',
  'editions.json',
  // Fleet deployment routing, cross-checked against module edgeFunctions below.
  'edge-functions.json',
  'engineering.json',
  'isolation.json',
  'modules.json',
  'provenance.json',
  'sales-catalog.json',
  'team-invitations.json',
]);

const SOURCE_EXTENSION = /\.(?:[cm]?[jt]sx?|json)$/;
const TEST_FILE = /\.test\.|__tests__|\/src\/dev\//;

function normalized(path) {
  return path.replaceAll('\\', '/').replace(/^\.\//, '');
}

function readJson(root, file) {
  return JSON.parse(readFileSync(join(root, file), 'utf8'));
}

function walk(root, relative, keep, out = []) {
  const absolute = join(root, relative);
  if (!existsSync(absolute)) return out;
  if (!statSync(absolute).isDirectory()) {
    if (keep(relative)) out.push(normalized(relative));
    return out;
  }
  for (const name of readdirSync(absolute)) {
    const child = normalized(join(relative, name));
    if (statSync(join(root, child)).isDirectory()) walk(root, child, keep, out);
    else if (keep(child)) out.push(child);
  }
  return out;
}

function migrations(root) {
  return readdirSync(join(root, 'supabase/migrations')).filter((file) => file.endsWith('.sql')).sort()
    .map((file) => [`supabase/migrations/${file}`, readFileSync(join(root, 'supabase/migrations', file), 'utf8')]);
}

export function pageInventory(root) {
  const pages = parsePageGrants(readFileSync(join(root, 'src/lib/access/pages.ts'), 'utf8'));
  for (const file of [...WORKSPACE_SLOTS.map((slot) => slot.grants), 'src/lib/setup/pageGrants.ts']) {
    for (const [id, grant] of parsePageGrants(readFileSync(join(root, file), 'utf8'))) pages.set(id, grant);
  }
  return pages;
}

export function routeInventory(root) {
  const files = ['src/App.tsx', ...WORKSPACE_SLOTS.map((slot) => slot.routes)];
  return new Set(files.flatMap((file) => parseRoutes(readFileSync(join(root, file), 'utf8')).map((route) => route.path)).filter(Boolean));
}

export function edgeFunctionInventory(root) {
  const directory = join(root, 'supabase/functions');
  if (!existsSync(directory)) return new Set();
  return new Set(readdirSync(directory, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && existsSync(join(directory, entry.name, 'index.ts')))
    .map((entry) => entry.name));
}

export function cronInventory(migrationSources) {
  const jobs = new Set();
  for (const [, sql] of migrationSources) {
    for (const match of sql.matchAll(/\bcron\.schedule\s*\(\s*'([^']+)'/g)) jobs.add(match[1]);
  }
  return jobs;
}

export function workerLaneInventory(indexSource, packageJson = {}, agentSource = '') {
  const lanes = new Set();
  const source = indexSource.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  for (const match of source.matchAll(/\b([a-z][A-Za-z0-9]*(?:PollLoop|Loop))\s*\(/g)) lanes.add(match[1]);
  for (const [name, command] of Object.entries(packageJson.scripts ?? {})) {
    if (!name.startsWith('start:') || typeof command !== 'string') continue;
    const entry = /dist\/([A-Za-z0-9_-]+)\.js/.exec(command)?.[1];
    if (entry) lanes.add(entry);
  }
  if (/\bexport\s+async\s+function\s+drainWhatsAppAgentOnce\s*\(/.test(agentSource)) lanes.add('drainWhatsAppAgentOnce');
  return lanes;
}

function policyInventory(root) {
  const paths = new Set();
  const visited = new Set();
  const visit = (file) => {
    file = normalized(file);
    if (visited.has(file) || !existsSync(join(root, file))) return;
    visited.add(file);
    const source = readFileSync(join(root, file), 'utf8');
    for (const match of source.matchAll(/['"`](\/api\/[a-z0-9_./\[\]-]+)/gi)) paths.add(match[1]);
    for (const match of source.matchAll(/from\s+['"](\.[^'"]+)['"]/g)) {
      let imported = normalized(join(dirname(file), match[1]));
      imported = imported.replace(/\.js$/, '.ts');
      if (existsSync(join(root, imported))) visit(imported);
    }
  };
  visit('src/lib/isolation/policy.ts');
  return paths;
}

export function apiInventory(root) {
  const paths = policyInventory(root);
  const inventory = readJson(root, 'config/api-isolation-inventory.json');
  for (const entry of inventory.wrappedEntryPoints ?? []) {
    paths.add(`/${entry.replace(/\.ts$/, '').replace(/\/index$/, '')}`);
  }
  for (const file of readdirSync(join(root, 'config'))) {
    if (!file.endsWith('.json') || NON_CAPABILITY_CONFIGS.has(file)) continue;
    const config = readJson(root, `config/${file}`);
    for (const path of config.apiPaths ?? []) paths.add(path);
  }
  return paths;
}

function owners(modules, field, label, problems, known = null) {
  const result = new Map();
  for (const module of modules) {
    const actual = module[field] ?? [];
    const planned = (module.planned?.[field] ?? []).filter((item) => known?.has(item));
    for (const item of [...actual, ...planned]) {
      const owners = result.get(item) ?? [];
      if (!owners.includes(module.key)) owners.push(module.key);
      result.set(item, owners);
    }
  }
  for (const [item, keys] of result) {
    if (keys.length > 1) problems.push(`${label} ${item} belongs to more than one module: ${keys.join(', ')}`);
  }
  return result;
}

function requireOne(result, item, label, problems, { stale = true, known = null } = {}) {
  const keys = result.get(item) ?? [];
  if (!keys.length) problems.push(`${label} ${item} belongs to no module`);
  if (stale && known && !known.has(item)) {
    for (const key of keys) problems.push(`${label} ${item} is listed by ${key} but no longer exists in the source inventory`);
  }
}

function apiOwner(modules, path) {
  let longest = -1;
  let keys = [];
  for (const module of modules) {
    for (const prefix of [...(module.apiPrefixes ?? []), ...(module.planned?.apiPrefixes ?? [])]) {
      if (!path.startsWith(prefix)) continue;
      if (prefix.length > longest) { longest = prefix.length; keys = [module.key]; }
      else if (prefix.length === longest && !keys.includes(module.key)) keys.push(module.key);
    }
  }
  return keys;
}

function permissionOwner(modules, kind, key) {
  let longest = -1;
  let exact = false;
  let keys = [];
  for (const module of modules) {
    for (const permission of [...(module.permissionPrefixes ?? []), ...(module.planned?.permissionPrefixes ?? [])]) {
      if ((permission.kind !== kind && permission.kind !== 'any') || !key.startsWith(permission.prefix)) continue;
      const exactCandidate = permission.kind === kind;
      const moreSpecific = permission.prefix.length > longest
        || (permission.prefix.length === longest && exactCandidate && !exact);
      if (moreSpecific) {
        longest = permission.prefix.length;
        exact = exactCandidate;
        keys = [module.key];
      } else if (permission.prefix.length === longest && exactCandidate === exact && !keys.includes(module.key)) {
        keys.push(module.key);
      }
    }
  }
  return keys;
}

function importTarget(file, specifier) {
  if (specifier.startsWith('@/')) return normalized(`src/${specifier.slice(2)}`).replace(SOURCE_EXTENSION, '');
  if (!specifier.startsWith('.')) return null;
  return normalized(join(dirname(file), specifier)).replace(SOURCE_EXTENSION, '');
}

export function importBoundaryProblems(root, modules, editions) {
  const problems = [];
  const editionKeys = Object.values(editions.editions ?? {}).map((edition) => new Set(edition.modules ?? []));
  const inBoth = editionKeys.length > 1
    ? new Set([...editionKeys[0]].filter((key) => editionKeys.slice(1).every((keys) => keys.has(key))))
    : new Set(editionKeys[0] ?? []);
  const inEither = new Set(editionKeys.flatMap((keys) => [...keys]));
  const restricted = modules.filter((module) => !inBoth.has(module.key) && inEither.has(module.key) && (module.files?.length ?? 0) > 0);
  const core = modules.find((module) => module.key === 'core');
  if (!core || !restricted.length) return problems;
  const coreFiles = (core.files ?? []).flatMap((prefix) => walk(root, prefix, (file) => SOURCE_EXTENSION.test(file) && !TEST_FILE.test(file)));
  for (const file of new Set(coreFiles)) {
    const source = readFileSync(join(root, file), 'utf8');
    const specifiers = [
      ...[...source.matchAll(/(?:\bfrom\s*|\bimport\s*\(\s*|\brequire\s*\(\s*)['"]([^'"]+)['"]/g)].map((match) => match[1]),
      ...[...source.matchAll(/\bimport\s*['"]([^'"]+)['"]/g)].map((match) => match[1]),
    ];
    for (const specifier of specifiers) {
      const target = importTarget(file, specifier);
      if (!target) continue;
      for (const module of restricted) {
        const prefix = module.files.find((candidate) => target === candidate.replace(SOURCE_EXTENSION, '') || target.startsWith(candidate));
        if (prefix) problems.push(`${file} (core) imports ${specifier}, owned by edition-specific module ${module.key} (${prefix})`);
      }
    }
  }
  return problems;
}

export function checkRepository(root, injected = {}) {
  const manifest = injected.manifest ?? readJson(root, 'config/modules.json');
  const editions = injected.editions ?? readJson(root, 'config/editions.json');
  const modules = manifest.modules ?? [];
  const problems = [];
  const moduleKeys = modules.map((module) => module.key);
  if (new Set(moduleKeys).size !== moduleKeys.length) problems.push('module keys are not unique');
  for (const module of modules) {
    if ((module.key === 'core' || module.key === 'technical') !== (module.alwaysOn === true)) {
      problems.push(`module ${module.key} has an invalid alwaysOn value; only core and technical are always on`);
    }
    if (!['always', 'base', 'addon', 'pilot', 'not_built'].includes(module.sale)) {
      problems.push(`module ${module.key} has an invalid sale value`);
    }
    if ((module.sale === 'always') !== (module.alwaysOn === true)) {
      problems.push(`module ${module.key} sale and alwaysOn values disagree`);
    }
    if (!Array.isArray(module.requires)) problems.push(`module ${module.key} requires must be an array`);
    else for (const required of module.requires) {
      if (!moduleKeys.includes(required)) problems.push(`module ${module.key} requires unknown module ${required}`);
    }
  }
  for (const [edition, definition] of Object.entries(editions.editions ?? {})) {
    for (const key of definition.modules ?? []) if (!moduleKeys.includes(key)) problems.push(`edition ${edition} names unknown module ${key}`);
  }

  const migrationSources = injected.migrations ?? migrations(root);
  const pages = injected.pages ?? pageInventory(root);
  const routes = injected.routes ?? routeInventory(root);
  const catalog = injected.catalog ?? parseCatalog(migrationSources);
  const apis = injected.apis ?? apiInventory(root);
  const configs = injected.configs ?? new Set(readdirSync(join(root, 'config'))
    .filter((file) => file.endsWith('.json') && !NON_CAPABILITY_CONFIGS.has(file)).map((file) => `config/${file}`));
  const cronJobs = injected.cronJobs ?? cronInventory(migrationSources);
  const workerLanes = injected.workerLanes ?? workerLaneInventory(
    readFileSync(join(root, 'worker/src/index.ts'), 'utf8'),
    readJson(root, 'worker/package.json'),
    readFileSync(join(root, 'worker/src/appWhatsAppAgent/index.ts'), 'utf8'),
  );
  const edgeFunctions = injected.edgeFunctions ?? edgeFunctionInventory(root);
  const edgeFunctionDeployment = injected.edgeFunctionDeployment ?? readJson(root, 'config/edge-functions.json');

  const knownPages = new Set([...pages.keys(), ...routes]);
  const pageOwners = owners(modules, 'pages', 'page', problems, knownPages);
  for (const page of pages.keys()) requireOne(pageOwners, page, 'page', problems);
  for (const page of pageOwners.keys()) requireOne(pageOwners, page, 'page', problems, { known: knownPages });

  for (const path of apis) {
    const keys = apiOwner(modules, path);
    if (!keys.length) problems.push(`API path ${path} belongs to no module`);
    else if (keys.length > 1) problems.push(`API path ${path} has an ambiguous longest prefix in modules: ${keys.join(', ')}`);
  }

  for (const [key, kind] of catalog) {
    const keys = permissionOwner(modules, kind, key);
    if (!keys.length) problems.push(`permission ${kind}/${key} belongs to no module`);
    else if (keys.length > 1) problems.push(`permission ${kind}/${key} belongs to more than one module: ${keys.join(', ')}`);
  }

  const configOwners = owners(modules, 'configs', 'capability config', problems, configs);
  for (const file of configs) requireOne(configOwners, file, 'capability config', problems);
  for (const file of configOwners.keys()) requireOne(configOwners, file, 'capability config', problems, { known: configs });

  const cronOwners = owners(modules, 'cronJobs', 'cron job', problems, cronJobs);
  for (const job of cronJobs) requireOne(cronOwners, job, 'cron job', problems);
  for (const job of cronOwners.keys()) requireOne(cronOwners, job, 'cron job', problems, { known: cronJobs });

  const workerOwners = owners(modules, 'workerLanes', 'worker lane', problems, workerLanes);
  for (const lane of workerLanes) requireOne(workerOwners, lane, 'worker lane', problems);
  for (const lane of workerOwners.keys()) requireOne(workerOwners, lane, 'worker lane', problems, { known: workerLanes });

  const edgeOwners = owners(modules, 'edgeFunctions', 'edge function', problems, edgeFunctions);
  for (const fn of edgeOwners.keys()) requireOne(edgeOwners, fn, 'edge function', problems, { known: edgeFunctions });
  for (const [fn, key] of Object.entries(edgeFunctionDeployment.byCapability ?? {})) {
    if (!moduleKeys.includes(key)) {
      problems.push(`edge function ${fn} in config/edge-functions.json belongs to unknown module ${key}`);
      continue;
    }
    const module = modules.find((candidate) => candidate.key === key);
    const declared = [...(module.edgeFunctions ?? []), ...(module.planned?.edgeFunctions ?? [])];
    if (!declared.includes(fn)) {
      problems.push(`edge function ${fn} in config/edge-functions.json is assigned to ${key} but missing from that module's current or planned edgeFunctions`);
    }
  }

  problems.push(...importBoundaryProblems(root, modules, editions));
  return [...new Set(problems)].sort();
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
  const problems = checkRepository(root);
  if (process.argv.includes('--json')) {
    console.log(JSON.stringify({ ok: problems.length === 0, problems }, null, 2));
  } else if (problems.length) {
    for (const problem of problems) console.error(problem);
    console.error(`\n${problems.length} module problem(s): every page, API, permission, capability, worker lane and cron needs exactly one module.`);
  } else {
    console.log('Module check passed: every source inventory item has one module and core has no edition-specific imports.');
  }
  if (problems.length) process.exit(1);
}

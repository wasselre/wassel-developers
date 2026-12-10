#!/usr/bin/env node
/**
 * No screen calls a service this product does not have. middleware.ts answers
 * every path without an api/ entry with 503 CAPABILITY_DISABLED, and a person
 * would read that refusal, so a call to such a path has to be decided. Fails when:
 *   - a file the app loads calls an /api path that has no entry and is not listed below;
 *   - a path on GUARDED is not named in a guard in src/;
 *   - a listed path has an entry point again, or nothing the app loads calls it.
 * The app is followed from src/main.tsx through every import, lazy ones included.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

/** Direct provider access is allowed only where this file documents its budget owner. */
export const APPROVED_PROVIDER_FILES = {
  'api/_lib/aiUsage.ts': 'canonical budget and metering wrappers',
  'worker/src/lib/aiUsage.ts': 'generated copy of the canonical wrappers',
  'worker/src/ai/providers/anthropic.ts': 'the role lane owns one hold around each attempt',
  'worker/src/imageGen.ts': 'fal submission holds are settled by terminal polling rows',
  'worker/src/marketing/content/falTranscribe.ts': 'fal transcription reserves and records its units',
  'worker/src/transcription/elevenlabs.ts': 'ElevenLabs Scribe reserves and records its minutes like fal transcription',
  'worker/src/studioDesigner/fal.ts': 'trackUnits owns the fal hold and settlement',
  'supabase/functions/_shared/aiUsage.ts': 'Deno budget and metering wrappers',
  'supabase/functions/_shared/anthropic.ts': 'the cached Deno client is returned through trackedAnthropic',
  'scripts/file-ai/verify-provider-access.mjs': 'provider QA uses the approved inference wrappers; raw fetches are own-project storage only',
  'scripts/fleet/lib/aiBilling.mjs': 'administrative Anthropic organization API only; no inference',
};

const PROVIDER_ORIGINS = ['api.anthropic.com', 'queue.fal.run', 'fal.run', 'api.elevenlabs.io'];
/** A process.env name that reaches a provider. */
const PROVIDER_ENV = /ANTHROPIC|FAL|ELEVENLABS/;
const PROVIDER_SCAN_DIRS = ['api', 'worker/src', 'supabase/functions', 'scripts', 'src'];
const SKIPPED_SOURCE_NAME = /^(?:\.env(?:\..*)?|\.kimi(?:\..*)?|\.fleet|secrets|node_modules|\.git)$/;
const TEST_SOURCE = /(?:^|\/)(?:__tests__\/|[^/]+\.(?:test|spec)\.[cm]?[jt]sx?$)/;

function callName(expression) {
  if (ts.isIdentifier(expression) || ts.isPrivateIdentifier(expression)) return expression.text;
  if (ts.isPropertyAccessExpression(expression)) return expression.name.text;
  return '';
}

function providerEnvName(node) {
  let env;
  let name;
  if (ts.isPropertyAccessExpression(node)) {
    env = node.expression;
    name = node.name.text;
  } else if (ts.isElementAccessExpression(node) && ts.isStringLiteralLike(node.argumentExpression)) {
    env = node.expression;
    name = node.argumentExpression.text;
  } else return null;
  if (!ts.isPropertyAccessExpression(env) || env.name.text !== 'env' || !ts.isIdentifier(env.expression) || env.expression.text !== 'process') return null;
  return PROVIDER_ENV.test(name) ? name : null;
}

function rootIdentifier(node) {
  if (ts.isIdentifier(node)) return node.text;
  if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'trackedAnthropic') return 'trackedAnthropic';
  if (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) return rootIdentifier(node.expression);
  if (ts.isAsExpression(node) || ts.isParenthesizedExpression(node) || ts.isNonNullExpression(node) || ts.isTypeAssertionExpression(node)) return rootIdentifier(node.expression);
  return '';
}

function enclosingStreamFactory(node) {
  let current = node.parent;
  while (current && !ts.isFunctionLike(current)) current = current.parent;
  if (!current) return '';
  if (ts.isVariableDeclaration(current.parent) && ts.isIdentifier(current.parent.name)) return current.parent.name.text;
  if ((ts.isFunctionDeclaration(current) || ts.isFunctionExpression(current)) && current.name) return current.name.text;
  return '';
}

/**
 * Whether the text could hold a problem providerProblems reports, read before parsing it, so that only those files
 * are parsed: most hold none, and parsing every file kept the repository scan near its time limit on a busy runner
 * (8 Dec 2026). Each problem needs one of these words: "Anthropic" (a raw `new Anthropic` or a trackedAnthropic
 * client's `.stream`), or "fetch" with a provider origin (PROVIDER_ORIGINS) or a provider environment name
 * (PROVIDER_ENV). In a string or template a backslash before an ordinary character keeps that character ('\.' is '.',
 * '\a' is 'a'), and no word holds a backslash, so the words are looked for with every backslash taken out. The escapes
 * that make other characters (\u and \x, a legacy octal escape, a line continuation) and the only escape a name may
 * hold (\u) make the file parsed whatever it says. The test holds this against parsedProviderProblems.
 */
export function mayNameProvider(source) {
  const text = source.replaceAll('\\', '');
  return text.includes('Anthropic')
    || (text.includes('fetch') && (PROVIDER_ORIGINS.some((origin) => text.includes(origin)) || PROVIDER_ENV.test(text)))
    || /\\(?:[ux0-7]|\r|\n|\u2028|\u2029)/.test(source);
}

/** Find raw Anthropic construction and provider fetches without reading comments as code. */
export function providerProblems(source, file, approvedFiles = APPROVED_PROVIDER_FILES) {
  const normalized = file.replaceAll('\\', '/');
  if (TEST_SOURCE.test(normalized) || Object.hasOwn(approvedFiles, normalized)) return [];
  return mayNameProvider(source) ? parsedProviderProblems(source, normalized) : [];
}

/** The parse behind providerProblems, for any text: whatever it finds, mayNameProvider lets through. */
export function parsedProviderProblems(source, normalized) {
  const kind = normalized.endsWith('.tsx')
    ? ts.ScriptKind.TSX
    : normalized.endsWith('.jsx') ? ts.ScriptKind.JSX
      : /\.[cm]?js$/.test(normalized) ? ts.ScriptKind.JS : ts.ScriptKind.TS;
  const parsed = ts.createSourceFile(normalized, source, ts.ScriptTarget.Latest, true, kind);
  const rawConstructors = [];
  const providerFetches = [];
  const unwrappedStreams = [];
  const trackedClients = new Set(['trackedAnthropic']);
  const meteredFactories = new Set();
  const providerEnvValues = new Set();
  let namesProviderOrigin = false;
  const hasProviderEnv = (node) => {
    if (providerEnvName(node)) return true;
    if (ts.isIdentifier(node) && providerEnvValues.has(node.text)) return true;
    let found = false;
    ts.forEachChild(node, (child) => { if (hasProviderEnv(child)) found = true; });
    return found;
  };
  const collect = (node) => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
      if (ts.isCallExpression(node.initializer) && ts.isIdentifier(node.initializer.expression)
        && node.initializer.expression.text === 'trackedAnthropic') trackedClients.add(node.name.text);
      if (hasProviderEnv(node.initializer)) providerEnvValues.add(node.name.text);
    }
    if (ts.isBinaryExpression(node) && ts.isIdentifier(node.left) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken
      && hasProviderEnv(node.right)) providerEnvValues.add(node.left.text);
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'trackedAnthropicStream') {
      const factory = node.arguments[1];
      if (factory && ts.isIdentifier(factory)) meteredFactories.add(factory.text);
    }
    ts.forEachChild(node, collect);
  };
  // Two passes also catch a factory declared after the wrapper that receives it.
  collect(parsed);
  collect(parsed);
  const visit = (node) => {
    if (ts.isNewExpression(node) && callName(node.expression) === 'Anthropic') {
      const parent = node.parent;
      const tracked = ts.isCallExpression(parent) && parent.arguments[0] === node
        && ts.isIdentifier(parent.expression) && parent.expression.text === 'trackedAnthropic';
      if (!tracked) rawConstructors.push(node);
    }
    if (ts.isCallExpression(node)) {
      if (['fetch', 'fetchImpl'].includes(callName(node.expression))) providerFetches.push(node);
      if (ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === 'stream') {
        const client = rootIdentifier(node.expression.expression);
        if (trackedClients.has(client)) {
          let factory = node.parent;
          let direct = false;
          while (factory && !ts.isFunctionLike(factory)) factory = factory.parent;
          if (factory && ts.isCallExpression(factory.parent) && ts.isIdentifier(factory.parent.expression)
            && factory.parent.expression.text === 'trackedAnthropicStream' && factory.parent.arguments[1] === factory) direct = true;
          if (!direct && !meteredFactories.has(enclosingStreamFactory(node))) unwrappedStreams.push(node);
        }
      }
    }
    if ((ts.isStringLiteralLike(node) || ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node))
      && PROVIDER_ORIGINS.some((origin) => node.text.includes(origin))) {
      namesProviderOrigin = true;
    }
    ts.forEachChild(node, visit);
  };
  visit(parsed);
  const at = (node) => `${normalized}:${parsed.getLineAndCharacterOfPosition(node.getStart(parsed)).line + 1}`;
  const problems = rawConstructors.map((node) =>
    `${at(node)}: raw new Anthropic(...) must be directly nested in trackedAnthropic(...) or an approved budget-owning adapter`);
  for (const node of unwrappedStreams) {
    problems.push(`${at(node)}: .stream(...) on a trackedAnthropic client must be created by trackedAnthropicStream or an approved adapter`);
  }
  for (const node of providerFetches) {
    if (namesProviderOrigin || (node.arguments[0] && hasProviderEnv(node.arguments[0]))) {
      problems.push(`${at(node)}: raw ${callName(node.expression)}(...) with an Anthropic/fal origin or provider environment URL must use an approved budget wrapper`);
    }
  }
  return problems;
}

/** Paths with a guard of their own: the control or page stays hidden while the path is off (src/lib/services.ts). */
export const GUARDED = [
  '/api/analyze-reel', '/api/builder-agent', '/api/chat-ai-activity', '/api/client-ai-changes',
  '/api/doc-assist', '/api/document-status', '/api/files/compress-pdf', '/api/files/office-preview',
  '/api/generate-document', '/api/geo-elements', '/api/geo-elements-admin', '/api/geo-preference/labeling',
  '/api/geo-preference/proposals', '/api/geo-preference/simple-grade', '/api/hatif/outbound-ivr', '/api/icons/generate',
  '/api/marketing', '/api/marketing-os', '/api/marketing/generate', '/api/portal-registration', '/api/project-finder',
  '/api/research-project', '/api/resolve-maps-url', '/api/retell/create-call', '/api/run-button-workflow',
  '/api/share-links/create', '/api/templates/project-message-ai', '/api/translate',
  '/api/transliterate-name', '/api/value-translate', '/api/whatsapp/send-media-batch', '/api/workflow-agent',
];

/** Paths with no guard of their own, and why nothing reaches them. */
export const BEHIND = {
  '/api/client-prefs/from-text': 'its one host is the project finder page',
  '/api/geo-preference/review': 'only on the /geo-review page',
  '/api/haberchat/scheduled': 'config/whatsapp.json scheduledSendingEnabled is false',
  '/api/hatif/upload-audio': 'only inside an Automated Call action, which cannot be added',
  '/api/market-intelligence': 'market listings are archived',
  '/api/market-listing/translate': 'market listings are archived',
  '/api/rega-lookup': 'market listings are archived',
  '/api/send-document': 'only on a generated document, and none can be generated',
  '/api/share-links/revoke': 'only on a share link, and none can be created',
  '/api/share/download': 'only after /api/share/view answers',
  '/api/share/view': 'a share link, and none can be created',
  '/api/templates/clean-listing-images': 'market listings are archived',
  '/api/templates/listing-message': 'market listings are archived',
};

const CALL = /['"`](\/api\/[A-Za-z0-9_\-/]*)/g;
const IMPORT = /(?:from\s+|import\s*\(\s*|import\s+)['"]([^'"]+)['"]/g;

/** The /api paths named in code, skipping comment lines. */
export function namedPaths(source) {
  const paths = new Set();
  for (const line of source.split('\n')) {
    if (/^\s*(\*|\/\/)/.test(line)) continue;
    for (const match of line.matchAll(CALL)) paths.add(match[1]);
  }
  return paths;
}

/** True when an api/ entry answers the path. `[x]` is one segment; a path ending in / is a prefix. */
export function served(path, entries) {
  const bare = path.replace(/\/$/, '');
  return entries.some((entry) => {
    const route = `/${entry.replace(/\.ts$/, '')}`;
    if (path.endsWith('/') && route.startsWith(path)) return true;
    return new RegExp(`^${route.replace(/\[[^/]+\]/g, '[^/]+')}$`).test(bare);
  });
}

/** True when the sources name the path in a guard. */
export function guarded(path, source) {
  return source.includes(`serviceOn('${path}')`) || source.includes(`<RequireService path="${path}"`)
    || source.includes(`service: '${path}'`) || new RegExp(`\\b[a-z_]+: '${path}',`).test(source);
}

export function serviceProblems({ called, entries, guardSource, guardedList = GUARDED, behind = BEHIND }) {
  const problems = [];
  const decided = new Set([...guardedList, ...Object.keys(behind)]);
  for (const path of [...called].sort()) {
    if (!served(path, entries) && !decided.has(path)) {
      problems.push(`${path} is called but this product has no such service: add its entry to api/, or hide what calls it with serviceOn and list it here`);
    }
  }
  for (const path of guardedList) {
    if (!guarded(path, guardSource)) problems.push(`${path} is on GUARDED but no guard names it`);
  }
  for (const path of decided) {
    if (served(path, entries)) problems.push(`${path} has an entry point again, so it no longer belongs on the list`);
    else if (!called.has(path)) problems.push(`${path} is listed but nothing the app loads calls it`);
  }
  return problems;
}

const walk = (dir) => readdirSync(dir).flatMap((name) => {
  if (SKIPPED_SOURCE_NAME.test(name)) return [];
  const file = join(dir, name);
  return statSync(file).isDirectory() ? walk(file) : [file];
});

function resolveImport(root, from, spec) {
  let base;
  if (spec.startsWith('@/')) base = join(root, 'src', spec.slice(2));
  else if (spec.startsWith('.')) base = resolve(dirname(from), spec);
  else return null;
  const stem = base.replace(/\.js$/, '');
  return [base, `${stem}.ts`, `${stem}.tsx`, join(stem, 'index.ts'), join(stem, 'index.tsx')]
    .find((candidate) => existsSync(candidate) && statSync(candidate).isFile()) ?? null;
}

/** Every source file reachable from the entry point. */
export function loadedFiles(root, entry = join(root, 'src/main.tsx')) {
  const seen = new Set([entry]);
  const queue = [entry];
  while (queue.length) {
    const file = queue.pop();
    for (const match of readFileSync(file, 'utf8').matchAll(IMPORT)) {
      const target = resolveImport(root, file, match[1]);
      if (target && !seen.has(target)) { seen.add(target); queue.push(target); }
    }
  }
  return seen;
}

export function providerRepositoryProblems(root) {
  const problems = [];
  for (const dir of PROVIDER_SCAN_DIRS) {
    for (const file of walk(join(root, dir))) {
      if (!/\.[cm]?[jt]sx?$/.test(file)) continue;
      const name = relative(root, file).replaceAll('\\', '/');
      problems.push(...providerProblems(readFileSync(file, 'utf8'), name));
    }
  }
  return problems;
}

export function checkRepository(root) {
  const entries = walk(join(root, 'api')).map((file) => relative(root, file).replaceAll('\\', '/'))
    .filter((file) => file.endsWith('.ts') && !file.startsWith('api/_lib/') && !file.endsWith('.test.ts'));
  const sources = walk(join(root, 'src')).filter((file) => /\.tsx?$/.test(file) && !/\.test\.tsx?$/.test(file));
  const loaded = loadedFiles(root);
  const called = new Set();
  for (const file of loaded) {
    // The generated module map lists the paths the plan gate maps to modules; it calls nothing.
    if (relative(root, file).replaceAll('\\', '/') === 'config/moduleBindings.ts') continue;
    if (/\.tsx?$/.test(file) && !/\.test\.tsx?$/.test(file)) for (const path of namedPaths(readFileSync(file, 'utf8'))) called.add(path);
  }
  return [
    ...serviceProblems({ called, entries, guardSource: sources.map((file) => readFileSync(file, 'utf8')).join('\n') }),
    ...providerRepositoryProblems(root),
  ];
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const problems = checkRepository(resolve(dirname(fileURLToPath(import.meta.url)), '../..'));
  if (problems.length) {
    console.error(`Services: ${problems.length} problem(s):\n${problems.map((p) => `  ${p}`).join('\n')}`);
    process.exit(1);
  }
  console.log(`Services: every /api call is served or decided, and direct Anthropic/fal/ElevenLabs access is budget-wrapped (${Object.keys(APPROVED_PROVIDER_FILES).length} approved adapters).`);
}

#!/usr/bin/env node
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const SOURCE_FILE = /\.(?:ts|tsx|js|mjs|mts)$/;
const SOURCE_EXTENSIONS = ['.ts', '.tsx', '.js', '.mjs', '.mts'];
const TEST_FILE = /\.(?:test|spec)\.|__tests__/;
const EXCEPTIONS_FILE = 'scripts/product/json-import-exceptions.json';
const FIX_HINT = 'read the JSON through a generated TypeScript module: config/runtimeBindings.ts, config/moduleBindings.ts, or src/lib/isolation/instagramConfig.ts';

function normalized(path) {
  return path.replaceAll('\\', '/');
}

function scriptKind(file) {
  if (file.endsWith('.tsx')) return ts.ScriptKind.TSX;
  if (file.endsWith('.js') || file.endsWith('.mjs')) return ts.ScriptKind.JS;
  return ts.ScriptKind.TS;
}

function propertyName(name) {
  if (!name) return null;
  return ts.isIdentifier(name) || ts.isStringLiteral(name) ? name.text : null;
}

function isJsonType(property) {
  const value = property.value ?? property.initializer;
  return propertyName(property.name) === 'type' && value
    && ts.isStringLiteral(value) && value.text.toLowerCase() === 'json';
}

function hasJsonType(attributes) {
  return attributes?.elements.some(isJsonType) ?? false;
}

function diagnostic(file, sourceFile, position, message) {
  const line = sourceFile.getLineAndCharacterOfPosition(position).line + 1;
  return `${file}:${line}: ${message}`;
}

function multilineJsonAttributes(sourceFile, statement) {
  if (sourceFile.text[statement.end - 1] === ';') return null;
  const match = /^((?:\s+|\/\*[\s\S]*?\*\/|\/\/[^\r\n]*(?:\r?\n|$))*)(with|assert)\s*(\{[\s\S]*?\})/.exec(sourceFile.text.slice(statement.end));
  if (!match) return null;
  const parsed = ts.createSourceFile('attributes.ts', `const attributes = ${match[3]};`, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const object = parsed.statements[0].declarationList.declarations[0].initializer;
  if (!ts.isObjectLiteralExpression(object) || !object.properties.some(isJsonType)) return null;
  return statement.end + match[1].length;
}

function parseSource(file, source) {
  const sourceFile = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, scriptKind(file));
  const problems = [];
  const imports = [];
  const addImport = (specifier, attributed) => {
    if (!ts.isStringLiteralLike(specifier)) return;
    imports.push({
      specifier: specifier.text,
      attributed,
      line: sourceFile.getLineAndCharacterOfPosition(specifier.getStart(sourceFile)).line + 1,
    });
  };
  const visit = (node) => {
    if (ts.isImportDeclaration(node) || (ts.isExportDeclaration(node) && node.moduleSpecifier)) {
      const attributes = node.attributes ?? node.assertClause;
      const multilinePosition = attributes ? null : multilineJsonAttributes(sourceFile, node);
      const attributePosition = hasJsonType(attributes) ? attributes.getStart(sourceFile) : multilinePosition;
      if (attributePosition !== null) {
        problems.push(diagnostic(file, sourceFile, attributePosition, `JSON import attributes are rejected by Vercel's function bundler; ${FIX_HINT}`));
      }
      addImport(node.moduleSpecifier, Boolean(attributes) || multilinePosition !== null);
    }
    if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      const options = node.arguments[1];
      let attributed = false;
      if (options && ts.isObjectLiteralExpression(options)) {
        for (const property of options.properties) {
          if (property.name && ['with', 'assert'].includes(propertyName(property.name))) {
            if (!attributed) problems.push(diagnostic(file, sourceFile, property.getStart(sourceFile), `JSON import attributes are rejected by Vercel's function bundler; ${FIX_HINT}`));
            attributed = true;
          }
        }
      }
      if (node.arguments[0]) addImport(node.arguments[0], attributed);
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return { imports, problems };
}

export function sourceProblems(file, source) {
  return parseSource(file, source).problems;
}

function walk(root, directory, out = []) {
  const absolute = join(root, directory);
  if (!existsSync(absolute)) return out;
  for (const entry of readdirSync(absolute, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'dist') continue;
    const file = normalized(join(directory, entry.name));
    if (entry.isDirectory()) walk(root, file, out);
    else if (entry.isFile() && SOURCE_FILE.test(entry.name)) out.push(file);
  }
  return out;
}

function isFile(root, file) {
  const path = join(root, file);
  return existsSync(path) && statSync(path).isFile();
}

export function sourceFiles(root) {
  const files = [...walk(root, 'src'), ...walk(root, 'api')];
  if (isFile(root, 'middleware.ts')) files.push('middleware.ts');
  const config = join(root, 'config');
  if (existsSync(config)) {
    for (const entry of readdirSync(config, { withFileTypes: true })) {
      if (entry.isFile() && entry.name.endsWith('.ts')) files.push(`config/${entry.name}`);
    }
  }
  return files.sort();
}

function resolveSource(root, base) {
  let candidates;
  if (base.endsWith('.js')) {
    const stem = base.slice(0, -3);
    candidates = [`${stem}.ts`, `${stem}.tsx`, base];
  } else if (base.endsWith('.mjs')) {
    candidates = [`${base.slice(0, -4)}.mts`, base];
  } else if (SOURCE_FILE.test(base)) {
    candidates = [base];
  } else {
    candidates = [
      ...SOURCE_EXTENSIONS.map((extension) => `${base}${extension}`),
      ...SOURCE_EXTENSIONS.map((extension) => `${base}/index${extension}`),
    ];
  }
  return candidates.find((file) => isFile(root, file)) ?? null;
}

function importTarget(root, file, specifier) {
  let base = null;
  if (specifier.startsWith('@/')) base = normalized(`src/${specifier.slice(2)}`);
  else if (specifier.startsWith('.')) base = normalized(join(dirname(file), specifier));
  if (!base || base === '..' || base.startsWith('../')) return null;
  if (base.endsWith('.json')) return { json: base };
  const source = resolveSource(root, base);
  return source ? { source } : null;
}

function repositoryParser(root) {
  const cache = new Map();
  return (file) => {
    if (!cache.has(file)) cache.set(file, parseSource(file, readFileSync(join(root, file), 'utf8')));
    return cache.get(file);
  };
}

function serverEntries(root) {
  const entries = walk(root, 'api').filter((file) => !TEST_FILE.test(file));
  if (isFile(root, 'middleware.ts')) entries.push('middleware.ts');
  return entries;
}

function importGraph(root, entries, collectJson, parseFile) {
  const visited = new Set();
  const found = [];
  const problems = [];
  const visit = (file) => {
    if (visited.has(file)) return;
    visited.add(file);
    const parsed = parseFile(file);
    problems.push(...parsed.problems);
    for (const item of parsed.imports) {
      const target = importTarget(root, file, item.specifier);
      if (target?.json) {
        if (collectJson && !item.attributed) found.push({ file, json: target.json, line: item.line });
      } else if (target?.source) {
        visit(target.source);
      }
    }
  };
  for (const entry of entries.sort()) visit(entry);
  return {
    jsonImports: found.sort((a, b) => a.file.localeCompare(b.file) || a.json.localeCompare(b.json) || a.line - b.line),
    problems,
  };
}

export function serverJsonImports(root) {
  return importGraph(root, serverEntries(root), true, repositoryParser(root)).jsonImports;
}

function exceptionKey(file, json) {
  return `${file}\0${json}`;
}

function readExceptions(root) {
  const path = join(root, EXCEPTIONS_FILE);
  if (!existsSync(path)) return [];
  const parsed = JSON.parse(readFileSync(path, 'utf8'));
  return Array.isArray(parsed.exceptions) ? parsed.exceptions : [];
}

export function checkRepository(root) {
  const parseFile = repositoryParser(root);
  const server = importGraph(root, serverEntries(root), true, parseFile);
  const browser = importGraph(root, isFile(root, 'src/main.tsx') ? ['src/main.tsx'] : [], false, parseFile);
  const problems = [...new Set([
    ...sourceFiles(root).flatMap((file) => parseFile(file).problems),
    ...server.problems,
    ...browser.problems,
  ])];
  const imports = server.jsonImports;
  const exceptions = new Map();
  for (const exception of readExceptions(root)) {
    if (!exception || typeof exception.file !== 'string' || typeof exception.json !== 'string' || typeof exception.reason !== 'string') {
      problems.push(`${EXCEPTIONS_FILE}: every exception needs file, json and reason`);
      continue;
    }
    exceptions.set(exceptionKey(exception.file, exception.json), exception);
  }
  const used = new Set();
  for (const item of imports) {
    const key = exceptionKey(item.file, item.json);
    if (exceptions.has(key)) {
      used.add(key);
      continue;
    }
    problems.push(`${item.file}:${item.line}: server-reachable import of ${item.json} is refused by Node 24; ${FIX_HINT}`);
  }
  for (const [key, exception] of exceptions) {
    if (!used.has(key)) problems.push(`${EXCEPTIONS_FILE}: stale exception for ${exception.file} importing ${exception.json}; remove the entry`);
  }
  return problems;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
  const problems = checkRepository(root);
  for (const problem of problems) console.error(problem);
  if (problems.length) {
    console.error(`\n${problems.length} JSON import problem(s) found.`);
    process.exit(1);
  }
  console.log('JSON import check passed: no unsafe attributes or unlisted server-reachable JSON imports.');
}

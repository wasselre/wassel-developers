#!/usr/bin/env node
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import ts from 'typescript';

const DIALOGS = new Set(['confirm', 'alert', 'prompt']);
const BASELINE_FILE = 'scripts/product/design-baseline.json';

function addBinding(name, names) {
  if (!name) return;
  if (ts.isIdentifier(name)) {
    names.add(name.text);
    return;
  }
  if (ts.isBindingElement(name)) {
    addBinding(name.name, names);
    return;
  }
  if (ts.isArrayBindingPattern(name) || ts.isObjectBindingPattern(name)) {
    for (const element of name.elements) {
      if (ts.isBindingElement(element)) addBinding(element.name, names);
    }
  }
}

function functionWithBody(node) {
  return ts.isFunctionLike(node) && Boolean(node.body);
}

function createsLexicalScope(node) {
  return ts.isBlock(node) || ts.isCaseBlock(node) || ts.isForStatement(node)
    || ts.isForInStatement(node) || ts.isForOfStatement(node) || ts.isCatchClause(node)
    || ts.isModuleBlock(node) || ts.isClassExpression(node);
}

/** Count browser dialog calls, ignoring a bare name when a local binding shadows it. */
export function countGreyBoxes(source, fileName = 'source.ts') {
  const sourceFile = ts.createSourceFile(
    fileName,
    source,
    ts.ScriptTarget.Latest,
    true,
    fileName.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
  const scopes = new Map();
  const root = { parent: null, functionScope: true, names: new Set() };
  scopes.set(sourceFile, root);

  const varScope = (scope) => {
    let current = scope;
    while (!current.functionScope) current = current.parent;
    return current;
  };

  const buildScopes = (node, scope) => {
    let current = scope;
    if (ts.isFunctionDeclaration(node) || ts.isClassDeclaration(node)) addBinding(node.name, scope.names);
    if (ts.isImportEqualsDeclaration(node)) scope.names.add(node.name.text);
    if (ts.isImportDeclaration(node) && node.importClause) {
      addBinding(node.importClause.name, scope.names);
      const bindings = node.importClause.namedBindings;
      if (bindings && ts.isNamespaceImport(bindings)) scope.names.add(bindings.name.text);
      if (bindings && ts.isNamedImports(bindings)) {
        for (const element of bindings.elements) scope.names.add(element.name.text);
      }
    }

    if (functionWithBody(node)) {
      current = { parent: scope, functionScope: true, names: new Set() };
      scopes.set(node, current);
      if (ts.isFunctionExpression(node)) addBinding(node.name, current.names);
      for (const parameter of node.parameters) addBinding(parameter.name, current.names);
    } else if (createsLexicalScope(node)) {
      current = { parent: scope, functionScope: false, names: new Set() };
      scopes.set(node, current);
      if (ts.isClassExpression(node)) addBinding(node.name, current.names);
    }

    if (ts.isVariableDeclaration(node)) {
      const list = node.parent;
      const blockScoped = ts.isCatchClause(list)
        || (ts.isVariableDeclarationList(list) && Boolean(list.flags & ts.NodeFlags.BlockScoped));
      addBinding(node.name, blockScoped ? current.names : varScope(current).names);
    }
    ts.forEachChild(node, (child) => buildScopes(child, current));
  };
  ts.forEachChild(sourceFile, (node) => buildScopes(node, root));

  const shadowed = (scope, name) => {
    for (let current = scope; current; current = current.parent) {
      if (current.names.has(name)) return true;
    }
    return false;
  };

  const unwrapExpression = (expression) => {
    let current = expression;
    while (ts.isParenthesizedExpression(current) || ts.isAsExpression(current)
      || ts.isSatisfiesExpression(current) || ts.isNonNullExpression(current)
      || ts.isTypeAssertionExpression(current)) current = current.expression;
    return current;
  };
  const dialogProperty = (expression) => {
    if (ts.isPropertyAccessExpression(expression)) return expression.name.text;
    if (ts.isElementAccessExpression(expression)
      && (ts.isStringLiteral(expression.argumentExpression) || ts.isNoSubstitutionTemplateLiteral(expression.argumentExpression))) {
      return expression.argumentExpression.text;
    }
    return '';
  };

  let count = 0;
  const visit = (node, scope) => {
    const current = scopes.get(node) ?? scope;
    if (ts.isCallExpression(node)) {
      const called = unwrapExpression(node.expression);
      if ((ts.isPropertyAccessExpression(called) || ts.isElementAccessExpression(called))) {
        const owner = unwrapExpression(called.expression);
        if (ts.isIdentifier(owner) && ['window', 'globalThis', 'self'].includes(owner.text)
          && DIALOGS.has(dialogProperty(called))) count += 1;
      }
      if (ts.isIdentifier(called) && DIALOGS.has(called.text) && !shadowed(current, called.text)) count += 1;
    }
    ts.forEachChild(node, (child) => visit(child, current));
  };
  ts.forEachChild(sourceFile, (node) => visit(node, root));
  return count;
}

function sourceFiles(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return entry.isFile() && /\.tsx?$/.test(entry.name) ? [path] : [];
  }).sort();
}

export function collectGreyBoxes(root = 'src') {
  return Object.fromEntries(sourceFiles(root).map((file) => [file.replaceAll('\\', '/'), countGreyBoxes(readFileSync(file, 'utf8'), file)])
    .filter(([, count]) => count > 0));
}

export function baselineProblems(current, baseline) {
  const problems = [];
  for (const [file, count] of Object.entries(current)) {
    const before = baseline[file];
    if (before === undefined) problems.push(`${file}: new file with ${count} grey box${count === 1 ? '' : 'es'}`);
    else if (count > before) problems.push(`${file}: ${before} -> ${count}`);
  }
  return problems;
}

const total = (counts) => Object.values(counts).reduce((sum, count) => sum + count, 0);

function main() {
  const current = collectGreyBoxes();
  const baseline = JSON.parse(readFileSync(BASELINE_FILE, 'utf8'));
  const problems = baselineProblems(current, baseline);
  const update = process.argv.includes('--update');
  if (update && !problems.length) {
    writeFileSync(BASELINE_FILE, `${JSON.stringify(current, null, 2)}\n`);
  } else if (problems.length) {
    console.error(`Grey boxes may only decrease:\n  ${problems.join('\n  ')}`);
    process.exitCode = 1;
  }
  console.log(`grey boxes: ${total(baseline)} -> ${total(current)}${update && !problems.length ? ' (baseline updated)' : ''}`);
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) main();

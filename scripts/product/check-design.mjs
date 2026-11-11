#!/usr/bin/env node
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

const DIALOGS = new Set(['confirm', 'alert', 'prompt']);
const FORM_CONTROLS = new Set(['input', 'select', 'textarea']);
const BROWSER_DATE_TYPES = new Set(['date', 'datetime-local', 'time', 'month']);
const BASELINE_FILE = 'scripts/product/design-baseline.json';
const PROJECT_ROOT = fileURLToPath(new URL('../..', import.meta.url));
const STANDARD_PREFIX = 'src/components/ui/standard/';

export const CHECK_IDS = [
  'no-browser-date',
  'no-browser-dropdown',
  'no-grey-boxes',
  'no-hand-made-popups',
  'named-colours-only',
  'no-copper-text',
  'no-emoji',
  'latin-digits',
  'labels',
];

const ALLOWED_COLOURS = new Set([
  '#f8f5e9', '#ffffff', '#302820', '#6b4226', '#e8d9c0', '#b8734f',
  '#8e2f22', '#f6ded8', '#2f5634', '#e2ecdf', '#8a7a6c',
  'rgba(107,66,38,0.14)', 'rgba(107,66,38,0.20)', 'rgba(107,66,38,0.30)',
  'rgba(107,66,38,0.10)', 'rgba(48,40,32,0.12)',
]);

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

function parseSource(source, fileName) {
  return ts.createSourceFile(
    fileName,
    source,
    ts.ScriptTarget.Latest,
    true,
    fileName.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
}

export function countGreyBoxes(source, fileName = 'source.ts') {
  const sourceFile = parseSource(source, fileName);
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
      if (ts.isPropertyAccessExpression(called) || ts.isElementAccessExpression(called)) {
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

function visitNodes(sourceFile, callback) {
  const visit = (node) => {
    callback(node);
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
}

function jsxTagName(node) {
  return ts.isIdentifier(node.tagName) ? node.tagName.text : '';
}

function isJsxOpening(node) {
  return ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node);
}

function literalTexts(sourceFile) {
  const texts = [];
  visitNodes(sourceFile, (node) => {
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) || ts.isJsxText(node)) texts.push(node.text);
    if (ts.isTemplateExpression(node)) {
      texts.push(node.head.text);
      for (const span of node.templateSpans) texts.push(span.literal.text);
    }
  });
  return texts;
}

function countBrowserDates(sourceFile) {
  let count = 0;
  visitNodes(sourceFile, (node) => {
    if (!ts.isJsxAttribute(node) || node.name.text !== 'type' || !node.initializer) return;
    let value = '';
    if (ts.isStringLiteral(node.initializer)) value = node.initializer.text;
    if (ts.isJsxExpression(node.initializer) && node.initializer.expression) {
      const expression = node.initializer.expression;
      if (ts.isStringLiteral(expression) || ts.isNoSubstitutionTemplateLiteral(expression)) value = expression.text;
    }
    if (BROWSER_DATE_TYPES.has(value)) count += 1;
  });
  return count;
}

function countBrowserDropdowns(sourceFile) {
  let count = 0;
  visitNodes(sourceFile, (node) => {
    if (isJsxOpening(node) && jsxTagName(node) === 'select') count += 1;
  });
  return count;
}

function countPopupRules(text) {
  const fixedOverlay = text.match(/\bfixed\s+inset-0\b/g)?.length || 0;
  let fixedCss = 0;
  for (const match of text.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/[^{}]+\{([^{}]*)\}/g)) {
    const declarations = match[1];
    if (/\bposition\s*:\s*fixed\b/i.test(declarations) && /\binset\s*:\s*0(?:px)?\b/i.test(declarations)) fixedCss += 1;
  }
  return fixedOverlay + fixedCss;
}

function coloursIn(text) {
  const colours = text.match(/#[0-9a-fA-F]{8}\b|#[0-9a-fA-F]{6}\b|#[0-9a-fA-F]{4}\b|#[0-9a-fA-F]{3}\b|\b(?:rgba?|hsla?)\s*\([^)]*\)/g) || [];
  return colours.map((colour) => colour.toLowerCase().replace(/\s+/g, ''));
}

function countUnnamedColours(text) {
  return coloursIn(text).filter((colour) => !ALLOWED_COLOURS.has(colour)).length;
}

function countCopperText(text) {
  let count = 0;
  const declarations = text.match(/(?<![-\w])color\s*:[^;\n}]*/gi) || [];
  for (const declaration of declarations) {
    if (/#b8734f\b/i.test(declaration)
      || /rgba?\(\s*184[\s,]+\s*115[\s,]+\s*79/i.test(declaration)
      || /var\(\s*--[\w-]*copper[\w-]*\s*\)/i.test(declaration)) count += 1;
  }
  const utility = text.match(/\btext-(?:copper\b|\[#b8734f\]|\[var\(--[\w-]*copper[\w-]*\)\])/gi);
  return count + (utility?.length || 0);
}

function countMatches(text, regex) {
  return text.match(regex)?.length || 0;
}

function attributeValueKey(attribute, sourceFile) {
  const value = attribute.initializer;
  if (!value) return '';
  if (ts.isStringLiteral(value)) return `value:${value.text}`;
  if (ts.isJsxExpression(value) && value.expression) {
    if (ts.isStringLiteral(value.expression) || ts.isNoSubstitutionTemplateLiteral(value.expression)) {
      return `value:${value.expression.text}`;
    }
    return `expression:${value.expression.getText(sourceFile)}`;
  }
  return '';
}

function hasWrappingLabel(node) {
  for (let current = node.parent; current; current = current.parent) {
    if (ts.isJsxElement(current) && jsxTagName(current.openingElement) === 'label') return true;
  }
  return false;
}

function countUnlabelledControls(sourceFile) {
  const labelsFor = new Set();
  visitNodes(sourceFile, (node) => {
    if (!isJsxOpening(node) || jsxTagName(node) !== 'label') return;
    const attribute = node.attributes.properties.find((property) => ts.isJsxAttribute(property) && property.name.text === 'htmlFor');
    if (attribute) {
      const key = attributeValueKey(attribute, sourceFile);
      if (key) labelsFor.add(key);
    }
  });

  let count = 0;
  visitNodes(sourceFile, (node) => {
    if (!isJsxOpening(node) || !FORM_CONTROLS.has(jsxTagName(node))) return;
    const attributes = node.attributes.properties.filter(ts.isJsxAttribute);
    if (attributes.some((attribute) => attribute.name.text === 'aria-label' || attribute.name.text === 'aria-labelledby')) return;
    if (hasWrappingLabel(node)) return;
    const id = attributes.find((attribute) => attribute.name.text === 'id');
    if (id && labelsFor.has(attributeValueKey(id, sourceFile))) return;
    count += 1;
  });
  return count;
}

export function countFindings(source, fileName = 'source.tsx') {
  const counts = Object.fromEntries(CHECK_IDS.map((id) => [id, 0]));
  if (fileName.endsWith('.css')) {
    const text = source.replace(/\/\*[\s\S]*?\*\//g, '');
    counts['no-hand-made-popups'] = countPopupRules(text);
    counts['named-colours-only'] = countUnnamedColours(text);
    counts['no-copper-text'] = countCopperText(text);
    counts['no-emoji'] = countMatches(text, /(?:\p{Regional_Indicator}{2}|\p{Extended_Pictographic}(?:\uFE0F|\u200D\p{Extended_Pictographic})*|[0-9#*]\uFE0F\u20E3)/gu);
    counts['latin-digits'] = countMatches(text, /[\u0660-\u0669\u06F0-\u06F9]/g);
    return counts;
  }

  const sourceFile = parseSource(source, fileName);
  const literals = literalTexts(sourceFile).join('\n');
  let copperProperties = 0;
  visitNodes(sourceFile, (node) => {
    if (!ts.isPropertyAssignment(node)) return;
    const name = ts.isIdentifier(node.name) || ts.isStringLiteral(node.name) ? node.name.text : '';
    const value = node.initializer.getText(sourceFile);
    if (name === 'color' && (/#b8734f\b/i.test(value)
      || /rgba?\(\s*184[\s,]+\s*115[\s,]+\s*79/i.test(value)
      || /var\(\s*--[\w-]*copper[\w-]*\s*\)/i.test(value))) copperProperties += 1;
  });
  counts['no-browser-date'] = countBrowserDates(sourceFile);
  counts['no-browser-dropdown'] = countBrowserDropdowns(sourceFile);
  counts['no-grey-boxes'] = countGreyBoxes(source, fileName);
  counts['no-hand-made-popups'] = countPopupRules(literals);
  counts['named-colours-only'] = countUnnamedColours(literals);
  counts['no-copper-text'] = countCopperText(literals) + copperProperties;
  counts['no-emoji'] = countMatches(literals, /(?:\p{Regional_Indicator}{2}|\p{Extended_Pictographic}(?:\uFE0F|\u200D\p{Extended_Pictographic})*|[0-9#*]\uFE0F\u20E3)/gu);
  counts['latin-digits'] = countMatches(literals, /[\u0660-\u0669\u06F0-\u06F9]/g);
  counts.labels = countUnlabelledControls(sourceFile);
  return counts;
}

export function sourceFiles(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return entry.isFile() && /\.(?:tsx?|css)$/.test(entry.name) ? [path] : [];
  }).sort();
}

function emptyFindings() {
  return Object.fromEntries(CHECK_IDS.map((id) => [id, {}]));
}

export function collectFindings(root = 'src') {
  const findings = emptyFindings();
  for (const file of sourceFiles(root)) {
    const name = file.replaceAll('\\', '/');
    const counts = countFindings(readFileSync(file, 'utf8'), name);
    for (const id of CHECK_IDS) if (counts[id] > 0) findings[id][name] = counts[id];
  }
  return findings;
}

export function collectGreyBoxes(root = 'src') {
  return Object.fromEntries(sourceFiles(root).filter((file) => !file.endsWith('.css')).map((file) => {
    const name = file.replaceAll('\\', '/');
    return [name, countGreyBoxes(readFileSync(file, 'utf8'), name)];
  }).filter(([, count]) => count > 0));
}

export function compareBaseline(current, baseline) {
  const problems = [];
  const decreases = [];
  for (const id of CHECK_IDS) {
    const nowFiles = current[id] || {};
    const beforeFiles = baseline[id] || {};
    for (const [file, count] of Object.entries(nowFiles)) {
      const before = beforeFiles[file];
      if (before === undefined) problems.push(`${id} ${file}: new file with ${count}`);
      else if (count > before) problems.push(`${id} ${file}: ${before} -> ${count}`);
      else if (count < before) decreases.push(`${id} ${file}: ${before} -> ${count}`);
    }
    for (const [file, before] of Object.entries(beforeFiles)) {
      if (nowFiles[file] === undefined) decreases.push(`${id} ${file}: ${before} -> 0`);
    }
    for (const [file, count] of Object.entries(nowFiles)) {
      if (file.startsWith(STANDARD_PREFIX) && count > 0) problems.push(`${id} ${file}: standard pieces must have zero findings, found ${count}`);
    }
  }
  return { problems, decreases };
}

export function loweredBaseline(current, baseline) {
  const lowered = emptyFindings();
  for (const id of CHECK_IDS) {
    const nowFiles = current[id] || {};
    for (const [file, before] of Object.entries(baseline[id] || {})) {
      const now = nowFiles[file] || 0;
      if (now > 0) lowered[id][file] = Math.min(before, now);
    }
  }
  return lowered;
}

function total(counts) {
  return Object.values(counts || {}).reduce((sum, count) => sum + count, 0);
}

function main() {
  process.chdir(PROJECT_ROOT);
  const current = collectFindings();
  const baseline = JSON.parse(readFileSync(BASELINE_FILE, 'utf8'));
  const { problems, decreases } = compareBaseline(current, baseline);
  const update = process.argv.includes('--update-baseline');
  if (update && !problems.length && decreases.length) {
    writeFileSync(BASELINE_FILE, `${JSON.stringify(loweredBaseline(current, baseline), null, 2)}\n`);
  }
  for (const id of CHECK_IDS) console.log(`${id}: ${total(baseline[id])} -> ${total(current[id])}`);
  if (problems.length) {
    console.error(`Design findings may only decrease:\n  ${problems.join('\n  ')}`);
    process.exitCode = 1;
  } else if (decreases.length) {
    console.log(`${update ? 'Baseline lowered' : 'Lower the baseline'}:\n  ${decreases.join('\n  ')}`);
    if (!update) console.log('Run node scripts/product/check-design.mjs --update-baseline to record the decreases.');
  } else {
    console.log('Design baseline unchanged.');
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try {
    main();
  } catch (error) {
    console.error(`Design check failed: ${error.message}`);
    process.exitCode = 1;
  }
}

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
  'no-field-size-copies',
  'no-underlines',
];

export const CHECK_HINTS = {
  'no-browser-date': 'Use the standard date and time picker (P2).',
  'no-browser-dropdown': 'Use standard buttons, chips or the shared picker (P4).',
  'no-grey-boxes': 'Use the standard confirmation, undo or failure piece (P3/P5).',
  'no-hand-made-popups': 'Use the shared Sheet or Dialog (P3.5/P3.6).',
  'named-colours-only': 'Use a named B1 colour token; do not add Tailwind default palette colours (B1).',
  'no-copper-text': 'Use earth or shade for text; keep copper for icons, rings and outlines (B1.4).',
  'no-emoji': 'Use a lucide icon with aria-hidden instead of an emoji (B5).',
  'latin-digits': 'Display Latin digits 0-9; use escaped digits only in conversion code (B6.1).',
  labels: 'Associate the control with a label, aria-label or aria-labelledby (P7.7/A2).',
  'no-field-size-copies': 'Field and picker box sizes come from the shared standard field only (rule B, P7.1).',
  'no-underlines': 'Links and link-like buttons use the standard-link look: colour and weight, a hover background, no underline (owner UI rule 7).',
};

/**
 * A page's style file stays loaded once the page has been opened, so a class that two page files define restyles the
 * other page in the same visit: on 13 Dec 2026 Brochures' rows squeezed Brand's fields, though each page passed alone.
 * These are the shared parts that several files style on purpose. Any other page gives its classes its own prefix.
 */
export const SHARED_CLASSES = new Set([
  'app-card', 'app-check', 'app-chip', 'app-empty', 'app-eyebrow', 'app-grid', 'app-marketing', 'app-modal-footer', 'app-muted', 'app-notice',
  'app-sales', 'app-sales-workspace', 'linkedin-comments', 'marketing-batch-plan', 'marketing-modal-actions', 'mos-root', 'mw-page', 'pa-table', 'pm-standard',
  'pm-standard__head', 'settings-std', 'shell-frame', 'sidebar',
]);

const NAMED_RGB = new Set([
  '248,245,233', '255,255,255', '48,40,32', '107,66,38', '232,217,192',
  '184,115,79', '142,47,34', '246,222,216', '47,86,52', '226,236,223', '138,122,108',
  '124,109,96', // hint brown, B1.9 (Saad, 13 December 2026)
]);
const DEFAULT_PALETTE = 'slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose';
const DEFAULT_PALETTE_RE = new RegExp(`\\b(?:text|bg|border|ring|fill|stroke|from|to)-(${DEFAULT_PALETTE})-(50|100|200|300|400|500|600|700|800|900|950)\\b`, 'g');
const THEME_SOURCE = readFileSync(join(PROJECT_ROOT, 'src/index.css'), 'utf8');
const APP_COLOUR_NAMES = new Set([...THEME_SOURCE.matchAll(/^\s*--color-([\w-]+)\s*:/gm)].map((match) => match[1].toLowerCase()));

function parseNumber(value) {
  const text = value.trim().toLowerCase();
  const number = Number.parseFloat(text);
  if (!Number.isFinite(number)) return null;
  if (text.endsWith('%')) return number / 100;
  return number;
}

export function parseColour(value) {
  const text = value.trim().toLowerCase();
  const hex = /^#([\da-f]+)$/.exec(text);
  if (hex) {
    if (![3, 4, 6, 8].includes(hex[1].length)) return null;
    const expanded = hex[1].length <= 4 ? [...hex[1]].map((digit) => digit + digit).join('') : hex[1];
    const channels = expanded.match(/.{2}/g).map((channel) => Number.parseInt(channel, 16));
    return { r: channels[0], g: channels[1], b: channels[2], a: channels.length === 4 ? channels[3] / 255 : 1 };
  }
  const fn = /^(rgba?|hsla?)\(\s*([^)]*)\s*\)$/.exec(text);
  if (!fn) return null;
  const name = fn[1];
  let parts;
  if (fn[2].includes(',')) {
    parts = fn[2].split(',').map((part) => part.trim());
  } else {
    const [channels, alpha] = fn[2].split('/').map((part) => part.trim());
    parts = channels.split(/\s+/).filter(Boolean);
    if (alpha) parts.push(alpha);
  }
  if (parts.length !== 3 && parts.length !== 4) return null;
  const alpha = parts.length === 4 ? parseNumber(parts[3]) : 1;
  if (alpha === null) return null;
  if (name.startsWith('rgb')) {
    const channels = parts.slice(0, 3).map((part) => {
      const number = parseNumber(part);
      return number !== null && part.trim().endsWith('%') ? number * 255 : number;
    });
    if (channels.some((channel) => channel === null)) return null;
    return { r: channels[0], g: channels[1], b: channels[2], a: alpha };
  }
  const hue = Number.parseFloat(parts[0]);
  const saturation = parseNumber(parts[1]);
  const lightness = parseNumber(parts[2]);
  if (!Number.isFinite(hue) || saturation === null || lightness === null
    || !parts[1].includes('%') || !parts[2].includes('%')) return null;
  const h = ((hue % 360) + 360) % 360 / 360;
  const hueChannel = (offset) => {
    const position = (h + offset) % 1;
    if (position < 1 / 6) return 6 * position;
    if (position < 1 / 2) return 1;
    if (position < 2 / 3) return (2 / 3 - position) * 6;
    return 0;
  };
  if (saturation === 0) return { r: lightness * 255, g: lightness * 255, b: lightness * 255, a: alpha };
  const q = lightness < 0.5 ? lightness * (1 + saturation) : lightness + saturation - lightness * saturation;
  const p = 2 * lightness - q;
  return {
    r: (p + (q - p) * hueChannel(1 / 3)) * 255,
    g: (p + (q - p) * hueChannel(0)) * 255,
    b: (p + (q - p) * hueChannel(-1 / 3)) * 255,
    a: alpha,
  };
}

function sameColour(left, right, tolerance = 0.51) {
  return Math.abs(left.r - right.r) <= tolerance && Math.abs(left.g - right.g) <= tolerance
    && Math.abs(left.b - right.b) <= tolerance && Math.abs(left.a - right.a) <= 0.0001;
}

const COPPER = { r: 184, g: 115, b: 79, a: 1 };
const COPPER_VARIABLES = new Set(['standard-copper']);
for (const match of THEME_SOURCE.matchAll(/^\s*(--[\w-]+)\s*:\s*([^;]+);/gm)) {
  const colour = parseColour(match[2]);
  if (colour && sameColour(colour, COPPER)) COPPER_VARIABLES.add(match[1].slice(2).toLowerCase());
}
export const COPPER_TEXT_UTILITIES = [...APP_COLOUR_NAMES].filter((name) => {
  const match = THEME_SOURCE.match(new RegExp(`^\\s*--color-${name}\\s*:\\s*([^;]+);`, 'im'));
  return match && sameColour(parseColour(match[1]), COPPER);
}).sort();

function allowedColour(colour) {
  const key = `${Math.round(colour.r)},${Math.round(colour.g)},${Math.round(colour.b)}`;
  const named = NAMED_RGB.has(key) && Math.abs(colour.a - 1) <= 0.0001;
  const earthBorder = key === '107,66,38' && colour.a >= 0.10 - 0.0001 && colour.a <= 0.30 + 0.0001;
  const shadeShadow = key === '48,40,32' && Math.abs(colour.a - 0.12) <= 0.0001;
  const shadeScrim = key === '48,40,32' && Math.abs(colour.a - 0.40) <= 0.0001;
  return named || earthBorder || shadeShadow || shadeScrim;
}

function copperValue(text) {
  if (parseColour(text) && sameColour(parseColour(text), COPPER)) return true;
  for (const match of text.matchAll(/var\(\s*--([\w-]+)/gi)) {
    if (COPPER_VARIABLES.has(match[1].toLowerCase())) return true;
  }
  return false;
}

function mask(match) {
  return match.replace(/[^\n]/g, ' ');
}

function maskCssNonColours(text) {
  return text.replace(/url\(\s*[^)]*\)|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/gi, mask);
}

function maskUrls(text) {
  return text.replace(/url\(\s*[^)]*\)|\b[a-z][a-z\d+.-]*:\/\/[^\s"'`<>)]*|\b(?:data|blob|mailto|tel):[^\s"'`<>)]*/gi, mask);
}

function colourFindings(text, base = 0) {
  const findings = [];
  for (const match of text.matchAll(/(?<![\w#])#[\da-fA-F]+\b|\b(?:rgba?|hsla?)\s*\([^)]*\)/g)) {
    const colour = parseColour(match[0]);
    if (colour && !allowedColour(colour)) findings.push({ offset: base + match.index });
  }
  return findings;
}

function cssDeclarationValues(text, base = 0) {
  const values = [];
  for (const match of text.matchAll(/(?:^|[{;])\s*[-\w]+\s*:\s*([^;{}]+)/gm)) {
    const offset = match.index + match[0].lastIndexOf(match[1]);
    values.push({ text: match[1], offset: base + offset });
  }
  return values;
}

function cssColourFindings(text) {
  return cssDeclarationValues(text).flatMap(({ text: value, offset }) => colourFindings(maskCssNonColours(value), offset));
}

function stripComments(source) {
  return source.replace(/\/\*[\s\S]*?\*\//g, mask);
}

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

function greyBoxFindings(sourceFile) {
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
  const findings = [];
  const visit = (node, scope) => {
    const current = scopes.get(node) ?? scope;
    if (ts.isCallExpression(node)) {
      const called = unwrapExpression(node.expression);
      let matched = false;
      if (ts.isPropertyAccessExpression(called) || ts.isElementAccessExpression(called)) {
        const owner = unwrapExpression(called.expression);
        matched = ts.isIdentifier(owner) && ['window', 'globalThis', 'self'].includes(owner.text)
          && DIALOGS.has(dialogProperty(called));
      }
      if (ts.isIdentifier(called) && DIALOGS.has(called.text) && !shadowed(current, called.text)) matched = true;
      if (matched) findings.push({ offset: called.getStart(sourceFile) });
    }
    ts.forEachChild(node, (child) => visit(child, current));
  };
  ts.forEachChild(sourceFile, (node) => visit(node, root));
  return findings;
}

export function countGreyBoxes(source, fileName = 'source.ts') {
  return greyBoxFindings(parseSource(source, fileName)).length;
}

function visitNodes(sourceFile, callback) {
  const visit = (node) => {
    callback(node);
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
}

function jsxTagName(node) {
  if (ts.isIdentifier(node.tagName)) return node.tagName.text;
  if (ts.isPropertyAccessExpression(node.tagName)) return node.tagName.name.text;
  return '';
}

function isJsxOpening(node) {
  return ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node);
}

function literalEntries(node, sourceFile = node.getSourceFile()) {
  const entries = [];
  const add = (literal) => entries.push({ node: literal, text: literal.text, raw: literal.getText(sourceFile), offset: literal.getStart(sourceFile) });
  visitNodes(node, (literal) => {
    if (ts.isStringLiteral(literal) || ts.isNoSubstitutionTemplateLiteral(literal) || ts.isJsxText(literal)) add(literal);
    if (ts.isTemplateExpression(literal)) {
      add(literal.head);
      for (const span of literal.templateSpans) add(span.literal);
    }
  });
  return entries;
}

function browserDateFindings(sourceFile) {
  const findings = [];
  visitNodes(sourceFile, (node) => {
    if (!ts.isJsxAttribute(node) || node.name.text !== 'type' || !node.initializer) return;
    let value = '';
    if (ts.isStringLiteral(node.initializer)) value = node.initializer.text;
    if (ts.isJsxExpression(node.initializer) && node.initializer.expression) {
      const expression = node.initializer.expression;
      if (ts.isStringLiteral(expression) || ts.isNoSubstitutionTemplateLiteral(expression)) value = expression.text;
    }
    if (BROWSER_DATE_TYPES.has(value)) findings.push({ offset: node.getStart(sourceFile) });
  });
  return findings;
}

function browserDropdownFindings(sourceFile) {
  const findings = [];
  visitNodes(sourceFile, (node) => {
    if (isJsxOpening(node) && jsxTagName(node) === 'select') findings.push({ offset: node.getStart(sourceFile) });
  });
  return findings;
}

function popupFindings(text, base = 0) {
  const findings = [];
  for (const match of text.matchAll(/\bfixed\s+inset-0\b/g)) findings.push({ offset: base + match.index });
  for (const match of text.matchAll(/[^{}]+\{([^{}]*)\}/g)) {
    const declarations = match[1];
    if (/\bposition\s*:\s*fixed\b/i.test(declarations) && /\binset\s*:\s*0(?:px)?\b/i.test(declarations)) {
      findings.push({ offset: base + match.index + match[0].indexOf(declarations) });
    }
  }
  return findings;
}

function defaultPaletteFindings(entries) {
  const findings = [];
  for (const entry of entries) {
    for (const match of entry.raw.matchAll(DEFAULT_PALETTE_RE)) {
      if (!APP_COLOUR_NAMES.has(`${match[1]}-${match[2]}`.toLowerCase())) {
        findings.push({ offset: entry.offset + match.index });
      }
    }
  }
  return findings;
}

function propertyName(node) {
  return ts.isIdentifier(node.name) || ts.isStringLiteral(node.name) ? node.name.text : '';
}

function iconElements(sourceFile) {
  const names = new Set(['svg']);
  visitNodes(sourceFile, (node) => {
    if (!ts.isImportDeclaration(node) || !ts.isStringLiteral(node.moduleSpecifier)
      || node.moduleSpecifier.text !== 'lucide-react' || !node.importClause) return;
    if (node.importClause.name) names.add(node.importClause.name.text);
    const bindings = node.importClause.namedBindings;
    if (bindings && ts.isNamespaceImport(bindings)) names.add(bindings.name.text);
    if (bindings && ts.isNamedImports(bindings)) {
      for (const element of bindings.elements) names.add(element.name.text);
    }
  });
  return names;
}

function copperClassFindings(entries) {
  const findings = [];
  for (const entry of entries) {
    for (const match of entry.raw.matchAll(/\btext-(?:\[([^\]]+)\]|([\w-]+))/gi)) {
      if ((match[1] && copperValue(match[1])) || (match[2] && COPPER_TEXT_UTILITIES.includes(match[2].toLowerCase()))) {
        findings.push({ offset: entry.offset + match.index });
      }
    }
  }
  return findings;
}

function iconOnlyChildren(node, icons) {
  if (!ts.isJsxOpeningElement(node) || !ts.isJsxElement(node.parent)) return false;
  const children = node.parent.children.filter((child) => !ts.isJsxText(child) || Boolean(child.text.trim()));
  if (!children.length) return false;
  return children.every((child) => {
    if (ts.isJsxElement(child)) {
      const tag = jsxTagName(child.openingElement);
      return icons.has(tag) || /Icon$/.test(tag) || iconOnlyChildren(child.openingElement, icons);
    }
    if (ts.isJsxExpression(child) && child.expression) {
      return ts.isIdentifier(child.expression) && child.expression.text === 'icon';
    }
    return false;
  });
}

function codeCopperFindings(sourceFile) {
  const copper = [];
  const icons = iconElements(sourceFile);
  visitNodes(sourceFile, (node) => {
    if (!isJsxOpening(node)) return;
    const tag = jsxTagName(node);
    const icon = icons.has(tag) || /Icon$/.test(tag) || iconOnlyChildren(node, icons);
    for (const attribute of node.attributes.properties) {
      if (!ts.isJsxAttribute(attribute)) continue;
      if (attribute.name.text === 'className' || attribute.name.text === 'class') {
        if (!icon) copper.push(...copperClassFindings(literalEntries(attribute)));
      }
      if (attribute.name.text !== 'style' || !attribute.initializer) continue;
      if (ts.isStringLiteral(attribute.initializer)) {
        if (!icon) {
          for (const match of attribute.initializer.text.matchAll(/(?:^|;)\s*color\s*:\s*([^;]+)/gi)) {
            if (copperValue(match[1])) copper.push({ offset: attribute.initializer.getStart(sourceFile) + 1 + match.index });
          }
        }
      }
      visitNodes(attribute, (child) => {
        if (!ts.isPropertyAssignment(child)) return;
        const entries = literalEntries(child.initializer);
        if (!icon && propertyName(child) === 'color' && entries.some((entry) => copperValue(entry.text))) {
          copper.push({ offset: child.getStart(sourceFile) });
        }
      });
    }
  });
  return copper;
}

function codeNamedColourFindings(sourceFile, literals) {
  const excludedAttributes = new Set(['href', 'to', 'id', 'key', 'src']);
  return literals.filter((entry) => {
    for (let current = entry.node.parent; current; current = current.parent) {
      if (ts.isJsxAttribute(current)) return !excludedAttributes.has(current.name.text);
    }
    return true;
  }).flatMap((entry) => colourFindings(maskUrls(entry.raw), entry.offset));
}

function cssCopperFindings(source) {
  const findings = [];
  for (const match of source.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (/(?:\bsvg\b|[.#_:-][\w-]*icon[\w-]*)/i.test(match[1])) continue;
    for (const declaration of match[2].matchAll(/(?<![-\w])color\s*:\s*([^;\n}]*)/gi)) {
      if (copperValue(declaration[1])) {
        findings.push({ offset: match.index + match[0].indexOf(match[2]) + declaration.index });
      }
    }
  }
  return findings;
}

// Rule B (P7.1, 6 Dec 2026): the box height, padding and text size of a field or picker live in the shared field; a
// screen's stylesheet that sets them on the shared classes makes that form drift from every other form.
const FIELD_BOX_SELECTOR = /\.standard-(?:field__(?:box|input|textarea)|picker-trigger(?:__value)?)(?![\w-])/;
const FIELD_SIZE_PROPERTY = /(?<![-\w])(?:height|min-height|padding(?:-block|-inline|-top|-bottom)?(?:-start|-end)?|font-size)\s*:/gi;
function cssFieldSizeFindings(source) {
  const findings = [];
  for (const match of source.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (!FIELD_BOX_SELECTOR.test(match[1])) continue;
    for (const declaration of match[2].matchAll(FIELD_SIZE_PROPERTY)) {
      findings.push({ offset: match.index + match[0].indexOf(match[2]) + declaration.index });
    }
  }
  return findings;
}

// Owner UI rule 7: no underline on links, breadcrumbs or link-like buttons, at rest or on hover.
const CSS_UNDERLINE_RE = /text-decoration(?:-line)?\s*:[^;}\n]*\bunderline\b/gi;
// Variants may be plain (hover:) or bracketed ([&_a]:, data-[open]:, aria-[current=page]:).
const CLASS_UNDERLINE_RE = /(?<![\w:.\]-])(?:(?:[\w-]*\[[^\]\s]*\]|[\w-]+):)*underline(?![\w.-])/g;
// Any value of textDecoration that holds an 'underline' string, conditional ones included.
const STYLE_UNDERLINE_RE = /textDecoration(?:Line)?\s*:[^,}\n]*?['"`][^'"`]*\bunderline\b/g;
const CSS_APPLY_RE = /@apply\b[^;}\n]*/g;

function cssUnderlineFindings(source) {
  const findings = [...source.matchAll(CSS_UNDERLINE_RE)].map((match) => ({ offset: match.index }));
  for (const apply of source.matchAll(CSS_APPLY_RE)) {
    for (const match of apply[0].matchAll(CLASS_UNDERLINE_RE)) findings.push({ offset: apply.index + match.index });
  }
  return findings;
}

function codeUnderlineFindings(sourceFile, literals) {
  const findings = [];
  for (const entry of literals) {
    // A lone 'underline' outside className is an editor mark or format name, not a class.
    if (entry.text.trim() === 'underline' && !isClassNameLiteral(entry.node)) continue;
    const css = [...entry.text.matchAll(CSS_UNDERLINE_RE)];
    for (const match of css.length ? css : entry.text.matchAll(CLASS_UNDERLINE_RE)) findings.push({ offset: entry.offset + 1 + match.index });
  }
  for (const match of sourceFile.getFullText().matchAll(STYLE_UNDERLINE_RE)) findings.push({ offset: match.index });
  return findings;
}

function isClassNameLiteral(node) {
  for (let current = node.parent; current; current = current.parent) {
    if (ts.isJsxAttribute(current)) return current.name.text === 'className';
    if (ts.isJsxElement(current) || ts.isJsxSelfClosingElement(current) || ts.isSourceFile(current)) return false;
  }
  return false;
}

function characterFindings(entries, regex) {
  const findings = [];
  for (const entry of entries) {
    for (const match of entry.raw.matchAll(regex)) findings.push({ offset: entry.offset + match.index });
  }
  return findings;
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

function unlabelledControlFindings(sourceFile) {
  const labelsFor = new Set();
  visitNodes(sourceFile, (node) => {
    if (!isJsxOpening(node) || jsxTagName(node) !== 'label') return;
    const attribute = node.attributes.properties.find((property) => ts.isJsxAttribute(property) && property.name.text === 'htmlFor');
    if (attribute) {
      const key = attributeValueKey(attribute, sourceFile);
      if (key) labelsFor.add(key);
    }
  });
  const findings = [];
  visitNodes(sourceFile, (node) => {
    if (!isJsxOpening(node) || !FORM_CONTROLS.has(jsxTagName(node))) return;
    const attributes = node.attributes.properties.filter(ts.isJsxAttribute);
    const type = attributes.find((attribute) => attribute.name.text === 'type');
    if (type && attributeValueKey(type, sourceFile) === 'value:hidden') return;
    if (attributes.some((attribute) => attribute.name.text === 'aria-label' || attribute.name.text === 'aria-labelledby')) return;
    if (hasWrappingLabel(node)) return;
    const id = attributes.find((attribute) => attribute.name.text === 'id');
    if (id && labelsFor.has(attributeValueKey(id, sourceFile))) return;
    findings.push({ offset: node.getStart(sourceFile) });
  });
  return findings;
}

function emptyFindingLists() {
  return Object.fromEntries(CHECK_IDS.map((id) => [id, []]));
}

function isTestFile(fileName) {
  return /(^|\/)[^/]+\.test\.[^/]+$/i.test(fileName.replaceAll('\\', '/'));
}

const EMOJI_RE = /\p{Emoji_Presentation}|\p{Extended_Pictographic}\uFE0F|[#*0-9]\uFE0F?\u20E3/gu;

function rawFindings(source, fileName) {
  const findings = emptyFindingLists();
  const testFile = isTestFile(fileName);
  if (fileName.endsWith('.css')) {
    const text = stripComments(source);
    findings['no-hand-made-popups'] = popupFindings(text);
    findings['named-colours-only'] = cssColourFindings(text);
    findings['no-copper-text'] = cssCopperFindings(text);
    if (!fileName.replaceAll('\\', '/').includes(STANDARD_PREFIX)) findings['no-field-size-copies'] = cssFieldSizeFindings(text);
    findings['no-underlines'] = cssUnderlineFindings(text);
    if (!testFile) {
      findings['no-emoji'] = characterFindings([{ raw: text, offset: 0 }], EMOJI_RE);
      findings['latin-digits'] = characterFindings([{ raw: text, offset: 0 }], /[\u0660-\u0669\u06F0-\u06F9]/g);
    }
    return findings;
  }
  const sourceFile = parseSource(source, fileName);
  const literals = literalEntries(sourceFile);
  findings['no-browser-date'] = browserDateFindings(sourceFile);
  findings['no-browser-dropdown'] = browserDropdownFindings(sourceFile);
  findings['no-grey-boxes'] = greyBoxFindings(sourceFile);
  findings['no-hand-made-popups'] = literals.flatMap((entry) => popupFindings(entry.raw, entry.offset));
  findings['named-colours-only'] = [
    ...codeNamedColourFindings(sourceFile, literals),
    ...defaultPaletteFindings(literals),
  ];
  findings['no-copper-text'] = codeCopperFindings(sourceFile);
  if (!testFile) {
    findings['no-emoji'] = characterFindings(literals, EMOJI_RE);
    findings['latin-digits'] = characterFindings(literals, /[\u0660-\u0669\u06F0-\u06F9]/g);
  }
  findings.labels = unlabelledControlFindings(sourceFile);
  findings['no-underlines'] = codeUnderlineFindings(sourceFile, literals);
  return findings;
}

function lineStarts(source) {
  const starts = [0];
  for (let index = 0; index < source.length; index += 1) if (source[index] === '\n') starts.push(index + 1);
  return starts;
}

function locationAt(starts, offset) {
  let low = 0;
  let high = starts.length;
  while (low + 1 < high) {
    const middle = Math.floor((low + high) / 2);
    if (starts[middle] <= offset) low = middle;
    else high = middle;
  }
  return { line: low + 1, column: offset - starts[low] + 1 };
}

function allowances(source) {
  const comments = [];
  for (const match of source.matchAll(/\/\/([^\n]*)|\/\*([\s\S]*?)\*\//g)) {
    const directive = /^\s*design-allow\s+([a-z-]+)\s*:\s*([^\n]+?)\s*$/.exec(match[1] ?? match[2]);
    if (!directive || !CHECK_IDS.includes(directive[1]) || !directive[2].trim()) continue;
    comments.push({ check: directive[1], reason: directive[2].trim(), offset: match.index, used: false });
  }
  return comments;
}

// The owner's recorded decision of 13 Dec 2026 (docs/design-standard.md, B1): the device frames and the post drawn inside
// them keep the devices' and the apps' own colours. These files only; everything around them keeps the named palette.
const realDevice = (name) => [`${STANDARD_PREFIX}DeviceFrames.tsx`, `${STANDARD_PREFIX}PostPreview.css`].includes(name) || name.startsWith(`${STANDARD_PREFIX}deviceScreens/`);

export function analyseSource(source, fileName = 'source.tsx') {
  const starts = lineStarts(source);
  const normalizedName = fileName.replaceAll('\\', '/');
  const standard = normalizedName.includes(STANDARD_PREFIX);
  const sharedOverlay = normalizedName === `${STANDARD_PREFIX}Overlay.tsx`
    || normalizedName === `${STANDARD_PREFIX}Overlay.css`;
  const allowedComments = standard ? [] : allowances(source);
  const raw = rawFindings(source, fileName);
  if (sharedOverlay) raw['no-hand-made-popups'] = [];
  if (realDevice(normalizedName)) raw['named-colours-only'] = raw['no-emoji'] = [];
  const findings = emptyFindingLists();
  const allowed = [];
  for (const id of CHECK_IDS) {
    for (const finding of raw[id]) {
      const location = locationAt(starts, finding.offset);
      const exception = allowedComments.find((comment) => !comment.used && comment.check === id
        && [location.line, location.line - 1].includes(locationAt(starts, comment.offset).line));
      if (exception) {
        exception.used = true;
        allowed.push({ check: id, file: fileName.replaceAll('\\', '/'), ...location, reason: exception.reason });
      } else {
        findings[id].push({ ...finding, ...location });
      }
    }
  }
  return { findings, allowed };
}

export function countFindings(source, fileName = 'source.tsx') {
  const { findings } = analyseSource(source, fileName);
  return Object.fromEntries(CHECK_IDS.map((id) => [id, findings[id].length]));
}

/** Splits a selector list at its own commas, never at those inside :is(), :has() or an attribute. */
function selectorParts(list) {
  const parts = [''];
  let depth = 0;
  for (const letter of list) {
    if (letter === '(' || letter === '[') depth += 1;
    else if (letter === ')' || letter === ']') depth -= 1;
    if (letter === ',' && depth === 0) parts.push('');
    else parts[parts.length - 1] += letter;
  }
  return parts.map((part) => part.trim()).filter(Boolean);
}

/**
 * The classes a style file defines: those its selectors begin with. A first part that names a second class, as
 * `.shared.own-page` or `.shared:has(.own-part)` does, reaches only that page, so it defines none.
 */
export function definedClasses(source) {
  const names = new Set();
  for (const [, selectors] of stripComments(source).matchAll(/([^{};]+)\{/g)) {
    if (selectors.trim().startsWith('@')) continue;
    for (const part of selectorParts(selectors)) {
      let depth = 0, end = 0;
      for (; end < part.length && (depth > 0 || !/[\s>+~]/.test(part[end])); end += 1) {
        if ('(['.includes(part[end])) depth += 1;
        else if (')]'.includes(part[end])) depth -= 1;
      }
      const classes = [...part.slice(0, end).matchAll(/\.(-?[a-zA-Z_][\w-]*)/g)].map((match) => match[1]);
      if (part.startsWith('.') && classes.length === 1) names.add(classes[0]);
    }
  }
  return names;
}

/** Classes defined by more than one page file: { name: [files] }. The kit's own files and the development previews are left out. */
export function sharedClassNames(sources) {
  const owners = new Map();
  for (const [file, source] of Object.entries(sources)) {
    const name = file.replaceAll('\\', '/');
    if (!name.endsWith('.css') || name.startsWith(STANDARD_PREFIX) || name.startsWith('src/dev/')) continue;
    for (const className of definedClasses(source)) owners.set(className, [...(owners.get(className) ?? []), name]);
  }
  return Object.fromEntries([...owners].filter(([name, files]) => files.length > 1 && !SHARED_CLASSES.has(name)).sort(([a], [b]) => a.localeCompare(b)));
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

export function collectFindingReport(root = 'src') {
  const counts = emptyFindings();
  const details = emptyFindingLists();
  const allowed = [];
  for (const file of sourceFiles(root)) {
    const name = file.replaceAll('\\', '/');
    const analysis = analyseSource(readFileSync(file, 'utf8'), name);
    for (const id of CHECK_IDS) {
      if (analysis.findings[id].length) {
        counts[id][name] = analysis.findings[id].length;
        details[id][name] = analysis.findings[id];
      }
    }
    allowed.push(...analysis.allowed);
  }
  return { counts, details, allowed };
}

export function collectFindings(root = 'src') {
  return collectFindingReport(root).counts;
}

export function collectGreyBoxes(root = 'src') {
  return Object.fromEntries(sourceFiles(root).filter((file) => !file.endsWith('.css')).map((file) => {
    const name = file.replaceAll('\\', '/');
    return [name, countGreyBoxes(readFileSync(file, 'utf8'), name)];
  }).filter(([, count]) => count > 0));
}

function total(counts) {
  return Object.values(counts || {}).reduce((sum, count) => sum + count, 0);
}

export function compareBaseline(current, baseline) {
  const problems = [];
  const decreases = [];
  const changes = [];
  const changedFiles = [];
  for (const id of CHECK_IDS) {
    const nowFiles = current[id] || {};
    const beforeFiles = baseline[id] || {};
    const beforeTotal = total(beforeFiles);
    const nowTotal = total(nowFiles);
    if (nowTotal > beforeTotal) problems.push(`${id}: project total ${beforeTotal} -> ${nowTotal}`);
    for (const [file, count] of Object.entries(nowFiles)) {
      const before = beforeFiles[file];
      if (before === undefined || count > before) {
        const description = before === undefined ? 'new file' : `${before} -> ${count}`;
        changes.push(`${id} ${file}: ${description}`);
        changedFiles.push({ check: id, file, before: before ?? 0, count });
      } else if (count < before) decreases.push(`${id} ${file}: ${before} -> ${count}`);
    }
    for (const [file, before] of Object.entries(beforeFiles)) {
      if (nowFiles[file] === undefined) decreases.push(`${id} ${file}: ${before} -> 0`);
    }
    for (const [file, count] of Object.entries(nowFiles)) {
      if (file.startsWith(STANDARD_PREFIX) && count > 0) {
        problems.push(`${id} ${file}: standard pieces must have zero findings, found ${count}`);
      }
    }
  }
  return { problems, decreases, changes, changedFiles };
}

export function loweredBaseline(current, baseline) {
  const lowered = emptyFindings();
  for (const id of CHECK_IDS) {
    if (total(current[id]) > total(baseline[id])) {
      throw new Error(`${id}: baseline updates may only lower counts.`);
    }
    for (const [file, count] of Object.entries(current[id] || {})) {
      if (count > 0 && !file.startsWith(STANDARD_PREFIX)) lowered[id][file] = count;
    }
  }
  return lowered;
}

function main() {
  process.chdir(PROJECT_ROOT);
  const report = collectFindingReport();
  const current = report.counts;
  const baseline = JSON.parse(readFileSync(BASELINE_FILE, 'utf8'));
  const comparison = compareBaseline(current, baseline);
  const update = process.argv.includes('--update-baseline');
  const problems = comparison.problems;
  const clashes = sharedClassNames(Object.fromEntries(sourceFiles('src').filter((file) => file.endsWith('.css')).map((file) => [file, readFileSync(file, 'utf8')])));
  for (const [name, files] of Object.entries(clashes)) problems.push(`class-names .${name}: defined in ${files.join(' and ')}. Give each page's classes their own prefix`);
  if (update && !problems.length && (comparison.decreases.length || comparison.changes.length)) {
    writeFileSync(BASELINE_FILE, `${JSON.stringify(loweredBaseline(current, baseline), null, 2)}\n`);
  }
  for (const id of CHECK_IDS) console.log(`${id}: ${total(baseline[id])} -> ${total(current[id])} — ${CHECK_HINTS[id]}`);
  if (comparison.changes.length) {
    console.log('Files with increased or new findings:');
    for (const change of comparison.changedFiles) {
      console.log(`  ${change.check} ${change.file}: ${change.before} -> ${change.count}`);
      for (const finding of report.details[change.check][change.file] || []) {
        console.log(`    ${change.file}:${finding.line}:${finding.column}`);
      }
    }
  }
  console.log(`design-allow: ${report.allowed.length}`);
  for (const allowed of report.allowed) {
    console.log(`  ${allowed.file}:${allowed.line}:${allowed.column} ${allowed.check}: ${allowed.reason}`);
  }
  if (problems.length) {
    console.error(`Design findings may only decrease, and no two pages may define one class:\n  ${problems.join('\n  ')}`);
    process.exitCode = 1;
  } else if (comparison.decreases.length || comparison.changes.length) {
    console.log(`${update ? 'Baseline lowered' : 'Lower the baseline'}:\n  ${comparison.decreases.join('\n  ')}`);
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

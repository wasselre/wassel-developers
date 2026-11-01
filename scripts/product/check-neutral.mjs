#!/usr/bin/env node
/**
 * Fails when a tracked runtime file holds a company's facts. The product is one codebase
 * for every company, so a company's name, phone, bank account, project or colour belongs
 * in its settings, never in a file.
 *
 *   node scripts/product/check-neutral.mjs          check; exits 1 on any finding
 *   node scripts/product/check-neutral.mjs --list   also print the exceptions and why each exists
 *
 * Not scanned, and why:
 *   docs/ and *.md       read by people working on the product; never served or shipped
 *   scripts/product/     these rules have to name what they look for
 *   binary files         fonts and images hold no searchable text
 *
 * Everything else is scanned, migrations included. scripts/product/neutral-exceptions.json
 * lists the only allowed findings, one file at a time, each with its reason and the most
 * findings it may hold, so a new company fact in an excepted file still fails.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

/** The IBAN check: the first four characters go last, letters become numbers, and the remainder modulo 97 is 1. */
export function isIban(text) {
  const compact = text.replace(/ /g, '');
  const digits = `${compact.slice(4)}${compact.slice(0, 4)}`.replace(/[A-Z]/g, (letter) => String(letter.charCodeAt(0) - 55));
  return [...digits].reduce((rest, digit) => (rest * 10 + Number(digit)) % 97, 0) === 1;
}

// A pattern's third item, when present, must also accept the match.
export const PATTERNS = [
  ['source company name', /alkhoyool/gi],
  ['source company name', /الخيول/g],
  ['source company phone', /966539488231|920006015|920018322/g],
  ['IBAN', /\bSA\d{2}(?: ?\d{4}){5}\b/g],
  // Other countries' lengths and letters look like ordinary codes, so these must pass the check.
  ['IBAN', /\b(?!SA)[A-Z]{2}\d{2}(?: ?[A-Z0-9]{4}){2,7}(?: ?[A-Z0-9]{1,3})?\b/g, isIban],
  ['source project name', /samma/gi],
  ['source brand colour', /#4c3c70/gi],
];

const IGNORED = [/^docs\//, /\.md$/i, /^scripts\/product\//];
const BINARY = /\.(png|jpe?g|gif|webp|ico|woff2?|ttf|otf|pdf|mp4|zip)$/i;

export const isScanned = (file) => !IGNORED.some((rule) => rule.test(file)) && !BINARY.test(file);

/** Every finding in a text, with its line, in file order. */
export function findFacts(text) {
  const findings = [];
  for (const [label, pattern, accepts] of PATTERNS) {
    for (const match of text.matchAll(pattern)) {
      if (accepts && !accepts(match[0])) continue;
      findings.push({ label, line: text.slice(0, match.index).split('\n').length, found: match[0] });
    }
  }
  return findings.sort((a, b) => a.line - b.line);
}

function repositoryFiles() {
  const listing = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], { maxBuffer: 1 << 28 });
  return [...new Set(listing.toString().trim().split('\n'))].filter(isScanned).filter((file) => existsSync(file));
}

function main() {
  const { exceptions } = JSON.parse(readFileSync('scripts/product/neutral-exceptions.json', 'utf8'));
  const allowed = new Map(exceptions.map((entry) => [entry.file, entry]));
  const failures = [];
  const used = new Map();
  const files = repositoryFiles();
  for (const file of files) {
    const buffer = readFileSync(file);
    if (buffer.includes(0)) continue;
    const findings = findFacts(buffer.toString('utf8'));
    if (!findings.length) continue;
    const exception = allowed.get(file);
    used.set(file, findings.length);
    if (exception && findings.length <= exception.max) continue;
    const limit = exception ? ` (${findings.length} found, ${exception.max} allowed)` : '';
    for (const { label, line, found } of findings) failures.push(`${file}:${line}  ${label}: ${found}${limit}`);
  }

  // Other work removes these files, so an entry that no longer applies is only a note.
  const stale = exceptions.filter((entry) => !used.has(entry.file)).map((entry) => entry.file);
  if (process.argv.includes('--list')) {
    for (const { file, max, reason } of exceptions) console.log(`${file} (up to ${max}): ${reason}`);
  }
  if (stale.length) console.log(`${stale.length} exception(s) no longer needed; remove them from neutral-exceptions.json:\n  ${stale.join('\n  ')}`);
  if (failures.length) {
    console.error(`Company facts found in runtime files (${failures.length}):\n  ${failures.join('\n  ')}`);
    console.error('Move the fact to the company profile, or use {{company}} in a template.');
    process.exit(1);
  }
  console.log(`Neutral: ${files.length} files checked, ${used.size} listed exception(s).`);
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) main();

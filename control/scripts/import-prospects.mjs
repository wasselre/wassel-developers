#!/usr/bin/env node
// Turns the researched companies file (Business Docs/Sales/Clients CRM/source/companies.json) into one SQL line for the
// control database's sales import (docs/hq/sales.md). It never connects to a database: it prints
//   SELECT control_private.hq_sales_import('<json>'::jsonb);
// to stdout, or writes it to the file given with --out. Someone with the service role runs it; running it again
// updates the same companies by their ref (C-0001, … in file order) and keeps their stage, people and contacts.
//
//   node control/scripts/import-prospects.mjs <companies.json> [--out <file.sql>]
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/** The file's Arabic verification labels and the codes the database keeps. */
export const CHECK_CODES = {
  'مطور مؤكد': 'confirmed',
  'مطور مؤكد (بحث في الإنترنت)': 'confirmed_web',
  'مرخّص في وافي': 'wafi',
  'قد لا يكون مطورًا سكنيًا': 'maybe_not_residential',
  'غير مؤكد': 'unverified',
};

/** The import function's longest text per field; a longer value would refuse the whole import. */
export const LIMITS = {
  ref: 10, name: 200, city: 80, cities: 300, dataSource: 200, wafiLicences: 200, crNumber: 40, units: 80, projectTypes: 200,
  sizeClass: 40, website: 300, phone: 80, email: 200, social: 600, about: 1000,
};

// Direction marks the research copied in from web pages; they are invisible and break search and matching.
const BIDI = /[‎‏‪-‮⁦-⁩]/g;

export function cleanText(value) {
  if (value === null || value === undefined) return null;
  const text = String(value).replace(BIDI, '').trim();
  return text === '' ? null : text;
}

/** Normalises the Arabic label (spaces, the two spellings of the tanween alef) before looking it up. */
export function checkCode(label) {
  const text = cleanText(label);
  if (!text) return 'unverified';
  const key = text.replace(/\s+/g, ' ').replace('مطورا سكنيا', 'مطورًا سكنيًا');
  const code = CHECK_CODES[key];
  if (!code) throw new Error(`Unknown verification label: ${text}`);
  return code;
}

export const refOf = (index) => `C-${String(index + 1).padStart(4, '0')}`;

/** One company of the file as the import function reads it; `cut` lists the fields shortened to their limit. */
export function mapCompany(row, index) {
  const cut = [];
  const text = (key, value) => {
    const clean = cleanText(value);
    if (clean === null) return null;
    const chars = [...clean];
    if (chars.length <= LIMITS[key]) return clean;
    cut.push(key);
    return `${chars.slice(0, LIMITS[key] - 1).join('')}…`;
  };
  const projects = typeof row.projects === 'number' && Number.isFinite(row.projects) ? Math.round(row.projects)
    : (cleanText(row.projects) !== null && /^\d+$/.test(cleanText(row.projects)) ? Number(cleanText(row.projects)) : null);
  // The research note has no column of its own: it joins the about text, so nothing found is lost.
  const about = [cleanText(row.about), cleanText(row.note)].filter(Boolean).join('\n\n') || null;
  const units = row.units === null || row.units === undefined ? null : String(row.units);
  const company = {
    ref: refOf(index),
    name: text('name', row.name),
    city: text('city', row.city),
    cities: text('cities', row.cities),
    checked: checkCode(row.check),
    dataSource: text('dataSource', row.src),
    wafiLicences: text('wafiLicences', row.lic),
    crNumber: text('crNumber', row.cr),
    projects,
    units: text('units', units),
    projectTypes: text('projectTypes', row.types),
    sizeClass: text('sizeClass', row.size),
    website: text('website', row.web),
    phone: text('phone', row.phone),
    email: text('email', row.email),
    social: text('social', row.social),
    about: text('about', about),
  };
  if (!company.name || [...company.name].length < 2) throw new Error(`Row ${index + 1} has no company name`);
  return { company, cut };
}

export function importSql(rows) {
  if (!Array.isArray(rows)) throw new Error('The companies file must hold a list');
  const mapped = rows.map(mapCompany);
  const json = JSON.stringify(mapped.map((entry) => entry.company));
  return {
    sql: `SELECT control_private.hq_sales_import('${json.replace(/'/g, "''")}'::jsonb);\n`,
    count: mapped.length,
    cut: mapped.flatMap((entry) => entry.cut.map((key) => `${entry.company.ref} ${key}`)),
  };
}

function main(argv) {
  const args = argv.slice(2);
  const outAt = args.indexOf('--out');
  const out = outAt >= 0 ? args[outAt + 1] : null;
  const file = args.find((arg, index) => !arg.startsWith('--') && index !== outAt + 1);
  if (!file || (outAt >= 0 && !out)) {
    process.stderr.write('Usage: node control/scripts/import-prospects.mjs <companies.json> [--out <file.sql>]\n');
    process.exit(2);
  }
  const { sql, count, cut } = importSql(JSON.parse(readFileSync(file, 'utf8')));
  if (out) writeFileSync(out, sql);
  else process.stdout.write(sql);
  process.stderr.write(`${count} companies${out ? ` written to ${out}` : ''}.${cut.length ? ` Shortened to the field limit: ${cut.join(', ')}.` : ''}\n`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main(process.argv);

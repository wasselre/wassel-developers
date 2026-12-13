// Generate the executable database catalog from the SAME outcome recipe as the UI:
//   node scripts/generate-sales-catalog.mjs
// config/sales-catalog.json is the catalog a company has after every migration. scripts/sales-catalog.test.mjs fails
// when the file, config.ts or the migrations differ.
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

/**
 * The one allowed difference. config.ts has newer colours for these six stages than the migrations store. The file
 * keeps the stored ones, or the defaults report (scripts/fleet/defaults-report.mjs), which compares stages whole,
 * would show every company as changed. A migration that stores the new colours empties this list.
 */
export const STORED_STAGE_COLORS = {
  'مهتم': '#C09B5F',
  'طلب حجز': '#C09B5F',
  'تمويل': '#C09B5F',
  'الإفراغ': '#C09B5F',
  'خاسر': '#8E4E3A',
  'يريد إيجار': '#8E4E3A',
};

export async function buildSalesCatalog() {
  const source = readFileSync('src/lib/salesProcess/config.ts', 'utf8');
  const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
  const { DEFAULT_SALES_PROCESS: process } = await import('data:text/javascript;base64,' + Buffer.from(js).toString('base64'));
  return { ...process, stages: process.stages.map((stage) => ({ ...stage, color: STORED_STAGE_COLORS[stage.value] ?? stage.color })) };
}

export const catalogText = (catalog) => JSON.stringify(catalog, null, 2) + '\n';

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  writeFileSync('config/sales-catalog.json', catalogText(await buildSalesCatalog()));
}

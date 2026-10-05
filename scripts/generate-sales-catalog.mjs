// Generate the executable database catalog from the SAME outcome recipe as the UI.
import { readFileSync, writeFileSync } from 'node:fs';
import ts from 'typescript';
const source = readFileSync('src/lib/salesProcess/config.ts', 'utf8');
const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
const { DEFAULT_SALES_PROCESS } = await import('data:text/javascript;base64,' + Buffer.from(js).toString('base64'));
writeFileSync('config/sales-catalog.json', JSON.stringify(DEFAULT_SALES_PROCESS, null, 2) + '\n');

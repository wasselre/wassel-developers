import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { completeOperatorStep } from './lineService/index.mjs';
import { targetStateForStep } from './lineService/checklist.mjs';
import { redact } from './lib/security.mjs';

export function formatTable(rows) {
  const safe = rows.map(row => redact(row));
  const columns = [...new Set(safe.flatMap(row => Object.keys(row)))];
  if (columns.length === 0) return '(no rows)';
  const value = item => typeof item === 'object' && item !== null ? JSON.stringify(item) : String(item ?? '');
  const widths = columns.map(column => Math.max(column.length, ...safe.map(row => value(row[column]).length)));
  const line = row => columns.map((column, index) => value(row[column]).padEnd(widths[index])).join('  ').trimEnd();
  return [line(Object.fromEntries(columns.map(column => [column, column]))), ...safe.map(line)].join('\n');
}

export async function runOps({ argv, db, output = line => console.log(line), actor = 'operator', advanceOrder, advanceOptions } = {}) {
  const [command, id, stepWord, stepName, doneWord] = argv;
  const reads = {
    orders: 'SELECT * FROM public.wa_ops_open_orders()',
    lines: 'SELECT * FROM public.wa_ops_lines()',
    gateways: 'SELECT * FROM public.wa_ops_gateways()',
  };
  if (reads[command]) {
    if (!db?.query) {
      const result = { dryRun: true, query: reads[command] };
      output(JSON.stringify(result));
      return result;
    }
    const result = await db.query(reads[command]);
    output(formatTable(result.rows));
    return result.rows;
  }
  if (command === 'order' && id && stepWord === 'step' && stepName && doneWord === 'done') {
    if (!db?.query) {
      const result = { dryRun: true, orderId: id, step: stepName, nextState: targetStateForStep(stepName) };
      output(JSON.stringify(result));
      return result;
    }
    const result = await completeOperatorStep({ db, orderId: id, step: stepName, actor, advanceOrder, advanceOptions });
    output(JSON.stringify(redact(result)));
    return result;
  }
  throw new Error('Use orders | lines | gateways | order <id> step <name> done');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    await runOps({ argv: process.argv.slice(2), actor: 'cli-dry-run' });
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
